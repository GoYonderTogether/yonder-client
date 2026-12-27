use super::{Context, Grant};
use sha2::{Digest, Sha256};

fn scope(context: &Context, grant: &Grant) -> [u8; 32] {
    let mut hash = Sha256::new();
    for field in [
        &context.owner_id,
        &context.device_id,
        &context.session_id,
        &grant.connection_id,
    ] {
        hash.update((field.len() as u64).to_be_bytes());
        hash.update(field.as_bytes());
    }
    hash.update(grant.revision.to_be_bytes());
    hash.finalize().into()
}

pub(super) fn save(context: &Context, grant: &Grant, bookmark: &[u8]) -> Result<(), String> {
    let data = [scope(context, grant).as_slice(), bookmark].concat();
    if unsafe { yonder_ios_directory_save(data.as_ptr(), data.len()) } {
        Ok(())
    } else {
        Err("unavailable".into())
    }
}

pub(super) fn forget() {
    unsafe { yonder_ios_directory_forget() };
}

pub(super) fn load(context: &Context, grant: &Grant) -> Result<Option<Vec<u8>>, ()> {
    read_record(context, grant, true)
}

pub(super) fn forget_matching(context: &Context, grant: &Grant) {
    if matches!(read_record(context, grant, false), Ok(Some(_))) {
        forget();
    }
}

fn read_record(
    context: &Context,
    grant: &Grant,
    discard_mismatch: bool,
) -> Result<Option<Vec<u8>>, ()> {
    extern "C" fn copy(ctx: *mut std::ffi::c_void, status: i32, bytes: *const u8, len: usize) {
        // The native callback is synchronous and retains ownership of the buffer.
        let out = unsafe { &mut *ctx.cast::<Result<Option<Vec<u8>>, ()>>() };
        *out = match status {
            0 if !bytes.is_null() => Ok(Some(
                unsafe { std::slice::from_raw_parts(bytes, len) }.to_vec(),
            )),
            3 => Ok(None),
            _ => Err(()),
        };
    }
    let mut data: Result<Option<Vec<u8>>, ()> = Err(());
    unsafe { yonder_ios_directory_load(std::ptr::addr_of_mut!(data).cast(), copy) };
    let Some(data) = data? else { return Ok(None) };
    match data.strip_prefix(scope(context, grant).as_slice()) {
        Some(bytes) if !bytes.is_empty() => Ok(Some(bytes.to_vec())),
        _ => {
            if discard_mismatch {
                forget();
            }
            Ok(None)
        }
    }
}

pub(super) fn probe(bytes: &[u8]) -> i32 {
    unsafe { yonder_ios_directory_probe(bytes.as_ptr(), bytes.len()) }
}

#[cfg(not(test))]
extern "C" {
    fn yonder_ios_directory_save(bytes: *const u8, len: usize) -> bool;
    fn yonder_ios_directory_load(ctx: *mut std::ffi::c_void, reply: super::commands::Reply);
    fn yonder_ios_directory_forget();
    fn yonder_ios_directory_probe(bytes: *const u8, len: usize) -> i32;
}

// Never let tests read or remove the installation's saved grant.
#[cfg(test)]
thread_local! {static FILE:std::cell::RefCell<Option<Vec<u8>>>=const{std::cell::RefCell::new(None)};}
#[cfg(test)]
unsafe fn yonder_ios_directory_save(bytes: *const u8, len: usize) -> bool {
    FILE.set(Some(
        unsafe { std::slice::from_raw_parts(bytes, len) }.to_vec(),
    ));
    true
}
#[cfg(test)]
unsafe fn yonder_ios_directory_load(ctx: *mut std::ffi::c_void, reply: super::commands::Reply) {
    FILE.with_borrow(|data| match data {
        None => reply(ctx, 3, std::ptr::null(), 0),
        Some(data) => reply(ctx, 0, data.as_ptr(), data.len()),
    });
}
#[cfg(test)]
unsafe fn yonder_ios_directory_forget() {
    FILE.set(None)
}
#[cfg(test)]
unsafe fn yonder_ios_directory_probe(_bytes: *const u8, _len: usize) -> i32 {
    5
}
