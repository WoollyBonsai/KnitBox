use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serialport::SerialPortType;
use tauri::ipc::{Channel, InvokeResponseBody};
use uuid::Uuid;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialPortInfoItem {
    pub port_name: String,
    pub description: String,
}

struct SerialSession {
    writer: Arc<Mutex<Box<dyn serialport::SerialPort>>>,
    stop: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct SerialManager {
    sessions: Arc<Mutex<HashMap<String, SerialSession>>>,
}

pub fn list_ports() -> Result<Vec<SerialPortInfoItem>, String> {
    let ports = serialport::available_ports().map_err(|e| format!("Serial scan failed: {e}"))?;
    Ok(ports
        .into_iter()
        .map(|p| {
            let description = match p.port_type {
                SerialPortType::UsbPort(info) => info
                    .product
                    .or(info.manufacturer)
                    .unwrap_or_else(|| format!("USB VID:{:04X} PID:{:04X}", info.vid, info.pid)),
                SerialPortType::PciPort => "PCI Serial".to_string(),
                SerialPortType::BluetoothPort => "Bluetooth Serial".to_string(),
                SerialPortType::Unknown => "Standard COM Port".to_string(),
            };
            SerialPortInfoItem {
                port_name: p.port_name,
                description,
            }
        })
        .collect())
}

impl SerialManager {
    pub fn connect(
        &self,
        port_name: String,
        baud_rate: u32,
        on_data: Channel<InvokeResponseBody>,
    ) -> Result<String, String> {
        let port = serialport::new(&port_name, baud_rate)
            .timeout(Duration::from_millis(80))
            .open()
            .map_err(|e| format!("Failed to open {port_name} at {baud_rate} baud: {e}"))?;

        let mut reader = port
            .try_clone()
            .map_err(|e| format!("Failed to clone serial port handle: {e}"))?;
        let writer = Arc::new(Mutex::new(port));
        let stop = Arc::new(AtomicBool::new(false));
        let stop_flag = Arc::clone(&stop);

        let session_id = Uuid::new_v4().to_string();
        if let Ok(mut map) = self.sessions.lock() {
            map.insert(
                session_id.clone(),
                SerialSession {
                    writer,
                    stop,
                },
            );
        }

        let sid = session_id.clone();
        let sessions_ref = Arc::clone(&self.sessions);

        std::thread::spawn(move || {
            let mut buf = [0u8; 2048];
            while !stop_flag.load(Ordering::Acquire) {
                match reader.read(&mut buf) {
                    Ok(0) => {}
                    Ok(n) => {
                        let _ = on_data.send(InvokeResponseBody::Raw(buf[..n].to_vec()));
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::TimedOut => {}
                    Err(_) => break,
                }
            }
            if let Ok(mut map) = sessions_ref.lock() {
                map.remove(&sid);
            }
            let _ = on_data.send(InvokeResponseBody::Raw(
                b"\r\n\x1b[90m[Serial port closed]\x1b[0m\r\n".to_vec(),
            ));
        });

        Ok(session_id)
    }

    pub fn write(&self, session_id: &str, data: &str) -> Result<(), String> {
        let writer = {
            let map = self.sessions.lock().map_err(|e| e.to_string())?;
            let sess = map.get(session_id).ok_or("Serial session not found")?;
            Arc::clone(&sess.writer)
        };
        let mut port = writer.lock().map_err(|e| e.to_string())?;
        port.write_all(data.as_bytes())
            .and_then(|_| port.flush())
            .map_err(|e| format!("Serial write failed: {e}"))
    }

    pub fn close(&self, session_id: &str) {
        if let Ok(mut map) = self.sessions.lock() {
            if let Some(sess) = map.remove(session_id) {
                sess.stop.store(true, Ordering::Release);
            }
        }
    }
}
