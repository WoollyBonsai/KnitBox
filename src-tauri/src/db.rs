use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection, Result as SqlResult};
use uuid::Uuid;

use crate::models::{
    ConnectionLog, CreateHostInput, CreateKeychainInput, CreatePortForwardInput,
    CreateSnippetInput, HostEntry, HostGroup, KeychainItem, KnownHost, PortForward, Snippet,
};
use crate::vault;

pub const CURRENT_SCHEMA_VERSION: i32 = 5;

pub struct Database {
    conn: Mutex<Connection>,
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
}

impl Database {
    pub fn init() -> Result<Self, String> {
        let base_dir = dirs::config_dir()
            .ok_or_else(|| "Could not determine user config directory".to_string())?;
        let data_dir = base_dir.join("KnitBox");
        fs::create_dir_all(&data_dir)
            .map_err(|e| format!("Failed to create data directory {}: {e}", data_dir.display()))?;

        let db_path = data_dir.join("knitbox.db");
        let existed = db_path.exists();

        let conn = Connection::open(&db_path)
            .map_err(|e| format!("Failed to open SQLite database: {e}"))?;

        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")
            .map_err(|e| format!("Failed to configure SQLite pragmas: {e}"))?;

        let current_version: i32 = conn
            .query_row("PRAGMA user_version;", [], |row| row.get(0))
            .map_err(|e| format!("Failed to read schema version: {e}"))?;

        if existed && current_version < CURRENT_SCHEMA_VERSION {
            backup_database(&data_dir, &db_path, current_version)?;
        }

        if current_version < 1 {
            apply_v1_schema(&conn).map_err(|e| format!("Failed to apply schema v1: {e}"))?;
        }
        if current_version < 2 {
            apply_v2_schema(&conn).map_err(|e| format!("Failed to apply schema v2: {e}"))?;
        }
        if current_version < 3 {
            apply_v3_schema(&conn).map_err(|e| format!("Failed to apply schema v3: {e}"))?;
        }
        if current_version < 4 {
            apply_v4_schema(&conn).map_err(|e| format!("Failed to apply schema v4: {e}"))?;
        }
        if current_version < 5 {
            apply_v5_schema(&conn).map_err(|e| format!("Failed to apply schema v5: {e}"))?;
        }

        Ok(Self {
            conn: Mutex::new(conn),
            data_dir,
            db_path,
        })
    }

    pub fn list_groups(&self) -> Result<Vec<HostGroup>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT id, name, color, created_at FROM groups ORDER BY name ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(HostGroup {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    color: row.get(2)?,
                    created_at: row.get(3)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<SqlResult<Vec<_>>>().map_err(|e| e.to_string())
    }

    pub fn create_group(&self, name: String, color: String) -> Result<HostGroup, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let group = HostGroup {
            id: Uuid::new_v4().to_string(),
            name: name.trim().to_string(),
            color,
            created_at: Utc::now().to_rfc3339(),
        };
        conn.execute(
            "INSERT INTO groups (id, name, color, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![group.id, group.name, group.color, group.created_at],
        )
        .map_err(|e| e.to_string())?;
        Ok(group)
    }

    pub fn list_hosts(&self) -> Result<Vec<HostEntry>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, protocol, hostname, port, username, group_id, tags,
                        use_cloudflared, prerouted_port, encrypted_password, notes, favorite,
                        last_connected_at, created_at, updated_at
                 FROM hosts
                 ORDER BY favorite DESC, updated_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let tags_json: String = row.get(7)?;
                let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
                let cf_int: i64 = row.get(8)?;
                let pre_int: i64 = row.get(9)?;
                let enc_pw: String = row.get(10)?;
                let fav_int: i64 = row.get(12)?;
                Ok(HostEntry {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    protocol: row.get(2)?,
                    hostname: row.get(3)?,
                    port: row.get(4)?,
                    username: row.get(5)?,
                    group_id: row.get(6)?,
                    tags,
                    use_cloudflared: cf_int != 0,
                    prerouted_port: pre_int != 0,
                    has_password: !enc_pw.is_empty(),
                    notes: row.get(11)?,
                    favorite: fav_int != 0,
                    last_connected_at: row.get(13)?,
                    created_at: row.get(14)?,
                    updated_at: row.get(15)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<SqlResult<Vec<_>>>().map_err(|e| e.to_string())
    }

    pub fn create_host(&self, input: CreateHostInput) -> Result<HostEntry, String> {
        let encrypted_pw = match input.password.as_deref() {
            Some(pw) if !pw.is_empty() => vault::encrypt_secret(pw)?,
            _ => String::new(),
        };

        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        let entry = HostEntry {
            id: Uuid::new_v4().to_string(),
            name: input.name.trim().to_string(),
            protocol: input.protocol.to_lowercase(),
            hostname: input.hostname.trim().to_string(),
            port: input.port,
            username: input.username.trim().to_string(),
            group_id: input.group_id,
            tags: input.tags,
            use_cloudflared: input.use_cloudflared,
            prerouted_port: input.prerouted_port,
            has_password: !encrypted_pw.is_empty(),
            notes: input.notes,
            favorite: input.favorite,
            last_connected_at: None,
            created_at: now.clone(),
            updated_at: now,
        };
        let tags_json = serde_json::to_string(&entry.tags).unwrap_or_else(|_| "[]".to_string());
        conn.execute(
            "INSERT INTO hosts (
                id, name, protocol, hostname, port, username, group_id, tags,
                use_cloudflared, prerouted_port, encrypted_password, notes, favorite,
                last_connected_at, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
            params![
                entry.id,
                entry.name,
                entry.protocol,
                entry.hostname,
                entry.port,
                entry.username,
                entry.group_id,
                tags_json,
                if entry.use_cloudflared { 1 } else { 0 },
                if entry.prerouted_port { 1 } else { 0 },
                encrypted_pw,
                entry.notes,
                if entry.favorite { 1 } else { 0 },
                entry.last_connected_at,
                entry.created_at,
                entry.updated_at,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(entry)
    }

    pub fn update_host(&self, id: String, input: CreateHostInput) -> Result<HostEntry, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        let tags_json = serde_json::to_string(&input.tags).unwrap_or_else(|_| "[]".to_string());

        let next_enc_pw: Option<String> = if input.clear_password.unwrap_or(false) {
            Some(String::new())
        } else if let Some(pw) = input.password.as_deref() {
            if pw.is_empty() {
                None
            } else {
                Some(vault::encrypt_secret(pw)?)
            }
        } else {
            None
        };

        let affected = if let Some(enc) = next_enc_pw {
            conn.execute(
                "UPDATE hosts
                 SET name = ?1, protocol = ?2, hostname = ?3, port = ?4, username = ?5,
                     group_id = ?6, tags = ?7, use_cloudflared = ?8, prerouted_port = ?9,
                     encrypted_password = ?10, notes = ?11, favorite = ?12, updated_at = ?13
                 WHERE id = ?14",
                params![
                    input.name.trim(),
                    input.protocol.to_lowercase(),
                    input.hostname.trim(),
                    input.port,
                    input.username.trim(),
                    input.group_id,
                    tags_json,
                    if input.use_cloudflared { 1 } else { 0 },
                    if input.prerouted_port { 1 } else { 0 },
                    enc,
                    input.notes,
                    if input.favorite { 1 } else { 0 },
                    now,
                    id,
                ],
            )
            .map_err(|e| e.to_string())?
        } else {
            conn.execute(
                "UPDATE hosts
                 SET name = ?1, protocol = ?2, hostname = ?3, port = ?4, username = ?5,
                     group_id = ?6, tags = ?7, use_cloudflared = ?8, prerouted_port = ?9,
                     notes = ?10, favorite = ?11, updated_at = ?12
                 WHERE id = ?13",
                params![
                    input.name.trim(),
                    input.protocol.to_lowercase(),
                    input.hostname.trim(),
                    input.port,
                    input.username.trim(),
                    input.group_id,
                    tags_json,
                    if input.use_cloudflared { 1 } else { 0 },
                    if input.prerouted_port { 1 } else { 0 },
                    input.notes,
                    if input.favorite { 1 } else { 0 },
                    now,
                    id,
                ],
            )
            .map_err(|e| e.to_string())?
        };

        if affected == 0 {
            return Err("Host not found".to_string());
        }
        drop(conn);
        self.list_hosts()?
            .into_iter()
            .find(|h| h.id == id)
            .ok_or_else(|| "Host not found after update".to_string())
    }

    pub fn set_host_password(&self, id: &str, password: &str) -> Result<(), String> {
        let enc = if password.is_empty() {
            String::new()
        } else {
            vault::encrypt_secret(password)?
        };
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE hosts SET encrypted_password = ?1, updated_at = ?2 WHERE id = ?3",
            params![enc, Utc::now().to_rfc3339(), id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_host_password(&self, id: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let enc: Result<String, _> = conn.query_row(
            "SELECT encrypted_password FROM hosts WHERE id = ?1",
            params![id],
            |row| row.get(0),
        );
        match enc {
            Ok(val) if !val.is_empty() => Ok(Some(vault::decrypt_secret(&val)?)),
            Ok(_) => Ok(None),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn delete_host(&self, id: String) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM hosts WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_keychain(&self) -> Result<Vec<KeychainItem>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, label, kind, username, public_key, fingerprint, notes, created_at
                 FROM keychain_items ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(KeychainItem {
                    id: row.get(0)?,
                    label: row.get(1)?,
                    kind: row.get(2)?,
                    username: row.get(3)?,
                    public_key: row.get(4)?,
                    fingerprint: row.get(5)?,
                    notes: row.get(6)?,
                    created_at: row.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<SqlResult<Vec<_>>>().map_err(|e| e.to_string())
    }

    pub fn create_keychain_item(&self, input: CreateKeychainInput) -> Result<KeychainItem, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let item = KeychainItem {
            id: Uuid::new_v4().to_string(),
            label: input.label.trim().to_string(),
            kind: input.kind.to_lowercase(),
            username: input.username.trim().to_string(),
            public_key: input.public_key,
            fingerprint: input.fingerprint,
            notes: input.notes,
            created_at: Utc::now().to_rfc3339(),
        };
        conn.execute(
            "INSERT INTO keychain_items (id, label, kind, username, public_key, fingerprint, notes, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                item.id, item.label, item.kind, item.username,
                item.public_key, item.fingerprint, item.notes, item.created_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(item)
    }

    pub fn delete_keychain_item(&self, id: String) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM keychain_items WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_port_forwards(&self) -> Result<Vec<PortForward>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, label, direction, bind_host, bind_port, target_host, target_port, host_id, created_at
                 FROM port_forwards ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(PortForward {
                    id: row.get(0)?,
                    label: row.get(1)?,
                    direction: row.get(2)?,
                    bind_host: row.get(3)?,
                    bind_port: row.get(4)?,
                    target_host: row.get(5)?,
                    target_port: row.get(6)?,
                    host_id: row.get(7)?,
                    created_at: row.get(8)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<SqlResult<Vec<_>>>().map_err(|e| e.to_string())
    }

    pub fn create_port_forward(&self, input: CreatePortForwardInput) -> Result<PortForward, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let pf = PortForward {
            id: Uuid::new_v4().to_string(),
            label: input.label.trim().to_string(),
            direction: input.direction.to_lowercase(),
            bind_host: input.bind_host.trim().to_string(),
            bind_port: input.bind_port,
            target_host: input.target_host.trim().to_string(),
            target_port: input.target_port,
            host_id: input.host_id,
            created_at: Utc::now().to_rfc3339(),
        };
        conn.execute(
            "INSERT INTO port_forwards (id, label, direction, bind_host, bind_port, target_host, target_port, host_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                pf.id, pf.label, pf.direction, pf.bind_host, pf.bind_port,
                pf.target_host, pf.target_port, pf.host_id, pf.created_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(pf)
    }

    pub fn delete_port_forward(&self, id: String) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM port_forwards WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_snippets(&self) -> Result<Vec<Snippet>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, command, tags, notes, created_at, updated_at
                 FROM snippets ORDER BY updated_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let tags_json: String = row.get(3)?;
                let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
                Ok(Snippet {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    command: row.get(2)?,
                    tags,
                    notes: row.get(4)?,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<SqlResult<Vec<_>>>().map_err(|e| e.to_string())
    }

    pub fn create_snippet(&self, input: CreateSnippetInput) -> Result<Snippet, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        let sn = Snippet {
            id: Uuid::new_v4().to_string(),
            name: input.name.trim().to_string(),
            command: input.command,
            tags: input.tags,
            notes: input.notes,
            created_at: now.clone(),
            updated_at: now,
        };
        let tags_json = serde_json::to_string(&sn.tags).unwrap_or_else(|_| "[]".to_string());
        conn.execute(
            "INSERT INTO snippets (id, name, command, tags, notes, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![sn.id, sn.name, sn.command, tags_json, sn.notes, sn.created_at, sn.updated_at],
        )
        .map_err(|e| e.to_string())?;
        Ok(sn)
    }

    pub fn delete_snippet(&self, id: String) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM snippets WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_known_hosts(&self) -> Result<Vec<KnownHost>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, hostname, port, key_type, fingerprint, added_at
                 FROM known_hosts ORDER BY added_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(KnownHost {
                    id: row.get(0)?,
                    hostname: row.get(1)?,
                    port: row.get(2)?,
                    key_type: row.get(3)?,
                    fingerprint: row.get(4)?,
                    added_at: row.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<SqlResult<Vec<_>>>().map_err(|e| e.to_string())
    }

    pub fn delete_known_host(&self, id: String) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM known_hosts WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn record_known_host(
        &self,
        hostname: String,
        port: u16,
        key_type: String,
        fingerprint: String,
    ) -> Result<(), String> {
        if fingerprint.is_empty() || hostname.trim().is_empty() {
            return Ok(());
        }
        let clean_host = hostname.trim().to_string();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        // Keep one canonical entry per hostname (latest key/port) to prevent duplicate rows.
        conn.execute(
            "DELETE FROM known_hosts WHERE LOWER(hostname) = LOWER(?1)",
            params![clean_host],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO known_hosts (id, hostname, port, key_type, fingerprint, added_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                Uuid::new_v4().to_string(),
                clean_host,
                port,
                key_type,
                fingerprint,
                Utc::now().to_rfc3339(),
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_logs(&self) -> Result<Vec<ConnectionLog>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, host_name, protocol, target, status, message, created_at
                 FROM connection_logs ORDER BY created_at DESC LIMIT 200",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(ConnectionLog {
                    id: row.get(0)?,
                    host_name: row.get(1)?,
                    protocol: row.get(2)?,
                    target: row.get(3)?,
                    status: row.get(4)?,
                    message: row.get(5)?,
                    created_at: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<SqlResult<Vec<_>>>().map_err(|e| e.to_string())
    }

    pub fn append_log(
        &self,
        host_name: String,
        protocol: String,
        target: String,
        status: String,
        message: String,
    ) -> Result<ConnectionLog, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let log = ConnectionLog {
            id: Uuid::new_v4().to_string(),
            host_name,
            protocol,
            target,
            status,
            message,
            created_at: Utc::now().to_rfc3339(),
        };
        conn.execute(
            "INSERT INTO connection_logs (id, host_name, protocol, target, status, message, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![log.id, log.host_name, log.protocol, log.target, log.status, log.message, log.created_at],
        )
        .map_err(|e| e.to_string())?;
        Ok(log)
    }

    pub fn clear_logs(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM connection_logs", [])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_settings(&self) -> Result<HashMap<String, String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT key, value FROM settings")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        let mut map = HashMap::new();
        for row in rows {
            let (k, v) = row.map_err(|e| e.to_string())?;
            map.insert(k, v);
        }
        Ok(map)
    }

    pub fn set_setting(&self, key: String, value: String) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn checkpoint_wal(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
            .map_err(|e| format!("Failed to checkpoint SQLite WAL: {e}"))?;
        Ok(())
    }
}

fn backup_database(data_dir: &Path, db_path: &Path, old_version: i32) -> Result<(), String> {
    let backup_dir = data_dir.join("backups");
    fs::create_dir_all(&backup_dir).map_err(|e| format!("Failed to create backups dir: {e}"))?;
    let stamp = Utc::now().format("%Y%m%dT%H%M%SZ");
    let backup_path = backup_dir.join(format!("knitbox-v{old_version}-{stamp}.db"));
    fs::copy(db_path, &backup_path)
        .map_err(|e| format!("Failed to back up database before migration: {e}"))?;
    Ok(())
}

fn apply_v1_schema(conn: &Connection) -> SqlResult<()> {
    conn.execute_batch(
        "
        BEGIN;
        CREATE TABLE IF NOT EXISTS groups (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            color TEXT NOT NULL DEFAULT '#1085ee',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tunnels (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            mode TEXT NOT NULL,
            hostname TEXT NOT NULL,
            local_port INTEGER NOT NULL,
            auto_start INTEGER NOT NULL DEFAULT 0,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS hosts (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            protocol TEXT NOT NULL,
            hostname TEXT NOT NULL,
            port INTEGER NOT NULL,
            username TEXT NOT NULL DEFAULT '',
            group_id TEXT REFERENCES groups(id) ON DELETE SET NULL,
            tags TEXT NOT NULL DEFAULT '[]',
            tunnel_id TEXT REFERENCES tunnels(id) ON DELETE SET NULL,
            notes TEXT NOT NULL DEFAULT '',
            favorite INTEGER NOT NULL DEFAULT 0,
            last_connected_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        PRAGMA user_version = 1;
        COMMIT;
        ",
    )
}

fn apply_v2_schema(conn: &Connection) -> SqlResult<()> {
    conn.execute_batch(
        "
        BEGIN;
        CREATE TABLE IF NOT EXISTS keychain_items (
            id TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            kind TEXT NOT NULL,
            username TEXT NOT NULL DEFAULT '',
            public_key TEXT NOT NULL DEFAULT '',
            fingerprint TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS port_forwards (
            id TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            direction TEXT NOT NULL,
            bind_host TEXT NOT NULL DEFAULT '127.0.0.1',
            bind_port INTEGER NOT NULL,
            target_host TEXT NOT NULL,
            target_port INTEGER NOT NULL,
            host_id TEXT REFERENCES hosts(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS snippets (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            command TEXT NOT NULL,
            tags TEXT NOT NULL DEFAULT '[]',
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS known_hosts (
            id TEXT PRIMARY KEY,
            hostname TEXT NOT NULL,
            port INTEGER NOT NULL,
            key_type TEXT NOT NULL,
            fingerprint TEXT NOT NULL,
            added_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS connection_logs (
            id TEXT PRIMARY KEY,
            host_name TEXT NOT NULL,
            protocol TEXT NOT NULL,
            target TEXT NOT NULL,
            status TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        PRAGMA user_version = 2;
        COMMIT;
        ",
    )
}

fn apply_v3_schema(conn: &Connection) -> SqlResult<()> {
    conn.execute_batch(
        "
        BEGIN;
        ALTER TABLE hosts ADD COLUMN use_cloudflared INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE hosts ADD COLUMN prerouted_port INTEGER NOT NULL DEFAULT 1;
        PRAGMA user_version = 3;
        COMMIT;
        ",
    )
}

fn apply_v4_schema(conn: &Connection) -> SqlResult<()> {
    conn.execute_batch(
        "
        BEGIN;
        ALTER TABLE hosts ADD COLUMN encrypted_password TEXT NOT NULL DEFAULT '';
        PRAGMA user_version = 4;
        COMMIT;
        ",
    )
}

fn apply_v5_schema(conn: &Connection) -> SqlResult<()> {
    conn.execute_batch(
        "
        BEGIN;
        DELETE FROM known_hosts
        WHERE id NOT IN (
            SELECT id FROM (
                SELECT id, MAX(added_at)
                FROM known_hosts
                GROUP BY LOWER(hostname)
            )
        );
        PRAGMA user_version = 5;
        COMMIT;
        ",
    )
}
