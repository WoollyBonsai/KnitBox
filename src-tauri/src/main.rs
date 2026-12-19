#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Hint NVIDIA Optimus & AMD Switchable Graphics drivers on Windows to select the
// highest-performance GPU (e.g., NVIDIA RTX / AMD Radeon) for rendering & decoding.
#[cfg(target_os = "windows")]
#[no_mangle]
#[used]
pub static NvOptimusEnablement: u32 = 1;

#[cfg(target_os = "windows")]
#[no_mangle]
#[used]
pub static AmdPowerXpressRequestHighPerformance: i32 = 1;

fn main() {
    knitbox_lib::run()
}
