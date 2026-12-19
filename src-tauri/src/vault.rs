use base64::{engine::general_purpose::STANDARD as B64, Engine};

#[cfg(windows)]
pub fn encrypt_secret(plaintext: &str) -> Result<String, String> {
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN,
    };

    if plaintext.is_empty() {
        return Ok(String::new());
    }

    let mut bytes = plaintext.as_bytes().to_vec();
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_mut_ptr(),
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };

    let ok = unsafe {
        CryptProtectData(
            &in_blob,
            std::ptr::null(),
            std::ptr::null(),
            null_mut(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 {
        return Err("DPAPI CryptProtectData failed".to_string());
    }

    let slice = unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
    let encoded = B64.encode(slice);
    unsafe {
        LocalFree(out_blob.pbData as _);
    }
    Ok(encoded)
}

#[cfg(windows)]
pub fn decrypt_secret(encoded: &str) -> Result<String, String> {
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN,
    };

    if encoded.trim().is_empty() {
        return Ok(String::new());
    }

    let mut raw = B64
        .decode(encoded.trim())
        .map_err(|e| format!("Invalid encrypted secret encoding: {e}"))?;
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: raw.len() as u32,
        pbData: raw.as_mut_ptr(),
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };

    let ok = unsafe {
        CryptUnprotectData(
            &in_blob,
            null_mut(),
            std::ptr::null(),
            null_mut(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 {
        return Err("DPAPI CryptUnprotectData failed".to_string());
    }

    let slice = unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
    let text = String::from_utf8_lossy(slice).to_string();
    unsafe {
        LocalFree(out_blob.pbData as _);
    }
    Ok(text)
}

#[cfg(not(windows))]
pub fn encrypt_secret(plaintext: &str) -> Result<String, String> {
    Ok(B64.encode(plaintext.as_bytes()))
}

#[cfg(not(windows))]
pub fn decrypt_secret(encoded: &str) -> Result<String, String> {
    let raw = B64.decode(encoded.trim()).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&raw).to_string())
}

#[cfg(windows)]
pub fn is_packaged_msix() -> bool {
    use windows_sys::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;
    let mut len: u32 = 0;
    let rc = unsafe { GetCurrentPackageFullName(&mut len, std::ptr::null_mut()) };
    // ERROR_INSUFFICIENT_BUFFER (122) or ERROR_SUCCESS (0) means running inside an MSIX package;
    // APPMODEL_ERROR_NO_PACKAGE (15700) means normal EXE / NSIS install.
    rc == 0 || rc == 122
}

#[cfg(not(windows))]
pub fn is_packaged_msix() -> bool {
    false
}
