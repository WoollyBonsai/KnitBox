use serde::Serialize;
use tauri::AppHandle;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockedKeyEvent {
    pub keysym: u32,
    pub down: bool,
}

#[cfg(windows)]
mod imp {
    use super::LockedKeyEvent;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use std::sync::{Mutex, OnceLock};
    use tauri::{AppHandle, Emitter};
    use windows_sys::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::Threading::{GetCurrentProcessId, GetCurrentThreadId};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_APPS, VK_CONTROL, VK_ESCAPE, VK_F4, VK_HOME, VK_LWIN, VK_MENU,
        VK_RWIN, VK_SNAPSHOT, VK_TAB,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetForegroundWindow, GetMessageW,
        GetWindowThreadProcessId, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx,
        HC_ACTION, KBDLLHOOKSTRUCT, MSG, WH_KEYBOARD_LL, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN,
        WM_SYSKEYUP,
    };

    static GRAB_ENABLED: AtomicBool = AtomicBool::new(false);
    static OWN_PID: AtomicU32 = AtomicU32::new(0);
    static HOOK_THREAD_STARTED: AtomicBool = AtomicBool::new(false);
    static APP_HANDLE: OnceLock<Mutex<Option<AppHandle>>> = OnceLock::new();

    fn app_slot() -> &'static Mutex<Option<AppHandle>> {
        APP_HANDLE.get_or_init(|| Mutex::new(None))
    }

    fn emit_locked_key(vk: u16, down: bool) {
        let keysym = match vk {
            x if x == VK_LWIN => 0xffeb,
            x if x == VK_RWIN => 0xffec,
            x if x == VK_APPS => 0xff67,
            x if x == VK_TAB => 0xff09,
            x if x == VK_ESCAPE => 0xff1b,
            x if x == VK_F4 => 0xffc1,
            x if x == VK_SNAPSHOT => 0xff61,
            _ => return,
        };
        if let Ok(guard) = app_slot().lock() {
            if let Some(app) = guard.as_ref() {
                let _ = app.emit("vnc-locked-key", LockedKeyEvent { keysym, down });
            }
        }
    }

    fn emit_lock_state(locked: bool) {
        if let Ok(guard) = app_slot().lock() {
            if let Some(app) = guard.as_ref() {
                let _ = app.emit("vnc-input-lock-changed", locked);
            }
        }
    }

    unsafe extern "system" fn ll_keyboard_proc(
        n_code: i32,
        w_param: WPARAM,
        l_param: LPARAM,
    ) -> LRESULT {
        if n_code == HC_ACTION as i32 && GRAB_ENABLED.load(Ordering::Acquire) {
            let fg = GetForegroundWindow();
            let mut fg_pid = 0u32;
            if !fg.is_null() {
                GetWindowThreadProcessId(fg, &mut fg_pid);
            }
            if fg_pid == OWN_PID.load(Ordering::Relaxed) && l_param != 0 {
                let kb = &*(l_param as *const KBDLLHOOKSTRUCT);
                let vk = kb.vkCode as u16;
                let msg = w_param as u32;
                let down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
                let _up = msg == WM_KEYUP || msg == WM_SYSKEYUP;

                let ctrl_down = GetAsyncKeyState(VK_CONTROL as i32) < 0;
                let alt_down = GetAsyncKeyState(VK_MENU as i32) < 0 || (kb.flags & 0x20) != 0;

                // Dedicated emergency release chord: Ctrl + Alt + Home
                if vk == VK_HOME && ctrl_down && alt_down {
                    if down {
                        GRAB_ENABLED.store(false, Ordering::Release);
                        emit_lock_state(false);
                    }
                    return 1;
                }

                // Intercept Windows shell / task-switching keys and forward to VNC instead
                let should_grab = vk == VK_LWIN
                    || vk == VK_RWIN
                    || vk == VK_APPS
                    || vk == VK_SNAPSHOT
                    || (vk == VK_TAB && alt_down)
                    || (vk == VK_ESCAPE && (alt_down || ctrl_down))
                    || (vk == VK_F4 && alt_down);

                if should_grab {
                    emit_locked_key(vk, down);
                    return 1;
                }
            }
        }
        CallNextHookEx(std::ptr::null_mut(), n_code, w_param, l_param)
    }

    fn ensure_hook_thread() {
        if HOOK_THREAD_STARTED
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }
        unsafe {
            OWN_PID.store(GetCurrentProcessId(), Ordering::Relaxed);
        }
        std::thread::spawn(|| unsafe {
            let _tid = GetCurrentThreadId();
            let hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(ll_keyboard_proc), std::ptr::null_mut(), 0);
            if hook.is_null() {
                HOOK_THREAD_STARTED.store(false, Ordering::Release);
                return;
            }
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            UnhookWindowsHookEx(hook);
            HOOK_THREAD_STARTED.store(false, Ordering::Release);
        });
    }

    pub fn set_locked(app: &AppHandle, locked: bool) {
        if let Ok(mut guard) = app_slot().lock() {
            *guard = Some(app.clone());
        }
        if locked {
            ensure_hook_thread();
        }
        GRAB_ENABLED.store(locked, Ordering::Release);
    }

    pub fn release() {
        GRAB_ENABLED.store(false, Ordering::Release);
    }
}

#[cfg(not(windows))]
mod imp {
    use tauri::AppHandle;
    pub fn set_locked(_app: &AppHandle, _locked: bool) {}
    pub fn release() {}
}

pub fn set_vnc_input_lock(app: &AppHandle, locked: bool) {
    imp::set_locked(app, locked);
}

pub fn release_vnc_input_lock() {
    imp::release();
}
