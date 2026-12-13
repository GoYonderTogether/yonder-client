use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Runtime};

pub const LIVE: u32 = 1;
pub const BATCH: u32 = 2;
pub const FETCH: u32 = 4;

// Do not cross the platform bridge for each 80ms audio packet.
#[derive(Default)]
pub struct Capacity(Mutex<Option<(Instant, u32)>>);
impl Capacity {
    pub fn flags<R: Runtime>(&self, app: &AppHandle<R>) -> u32 {
        if let Some((sample, flags)) = *self.0.lock().unwrap() {
            if sample.elapsed() < Duration::from_secs(2) {
                return flags;
            }
        }
        let next = probe(app);
        *self.0.lock().unwrap() = Some((Instant::now(), next));
        next
    }
}

#[cfg(target_vendor = "apple")]
fn probe<R: Runtime>(_: &AppHandle<R>) -> u32 {
    extern "C" {
        fn yonder_edge_capacity() -> u32;
    }
    // No inputs or owned objects cross the ABI. See edge_policy.m.
    unsafe { yonder_edge_capacity() }
}

#[cfg(target_os = "android")]
fn probe<R: Runtime>(app: &AppHandle<R>) -> u32 {
    #[derive(serde::Deserialize)]
    struct Answer {
        flags: u32,
    }
    crate::mobile::<R, Answer>(app, "edgeCapacity", serde_json::json!({})).map_or(0, |v| v.flags)
}

#[cfg(windows)]
fn probe<R: Runtime>(_: &AppHandle<R>) -> u32 {
    use windows::{
        Networking::Connectivity::{NetworkCostType, NetworkInformation},
        Win32::System::{
            Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
            SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
            Threading::GetSystemTimes,
        },
    };
    fn idle_cpu() -> bool {
        fn ticks() -> Option<(u64, u64)> {
            use windows::Win32::Foundation::FILETIME;
            fn time(t: FILETIME) -> u64 {
                ((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64
            }
            let (mut idle, mut kernel, mut user) = Default::default();
            unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.ok()?;
            Some((time(idle), time(kernel) + time(user)))
        }
        static LAST: Mutex<Option<(u64, u64)>> = Mutex::new(None);
        let Some((idle, all)) = ticks() else {
            return false;
        };
        let prev = LAST.lock().unwrap().replace((idle, all));
        prev.is_some_and(|(i, a)| idle.saturating_sub(i) * 100 > all.saturating_sub(a) * 35)
    }
    let mut power = SYSTEM_POWER_STATUS::default();
    let mut mem = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    if unsafe { GetSystemPowerStatus(&mut power) }.is_err()
        || unsafe { GlobalMemoryStatusEx(&mut mem) }.is_err()
        || power.SystemStatusFlag != 0
        || (power.ACLineStatus != 1 && power.BatteryLifePercent < 20)
        || mem.ullAvailPhys < 768 * 1024 * 1024
    {
        return 0;
    }
    let mut result = LIVE;
    if power.ACLineStatus == 1
        && mem.ullTotalPhys >= 15_000_000_000
        && mem.ullAvailPhys >= 5 * 1024 * 1024 * 1024
        && idle_cpu()
    {
        result |= BATCH;
    }
    let cheap = NetworkInformation::GetInternetConnectionProfile()
        .and_then(|p| p.GetConnectionCost())
        .and_then(|c| {
            Ok(c.NetworkCostType()? == NetworkCostType::Unrestricted
                && !c.Roaming()?
                && !c.BackgroundDataUsageRestricted()?)
        })
        .unwrap_or(false);
    if cheap && power.ACLineStatus == 1 {
        result |= FETCH;
    }
    result
}

#[cfg(not(any(target_vendor = "apple", windows, target_os = "android")))]
fn probe<R: Runtime>(_: &AppHandle<R>) -> u32 {
    0
}
