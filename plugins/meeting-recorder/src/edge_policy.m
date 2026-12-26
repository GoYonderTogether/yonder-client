#import <Foundation/Foundation.h>
#import <Network/Network.h>
#import <TargetConditionals.h>
#import <stdatomic.h>
#if TARGET_OS_IOS
#import <UIKit/UIKit.h>
#import <os/proc.h>
#else
#import <mach/mach.h>
#import <IOKit/ps/IOPowerSources.h>
#import <IOKit/ps/IOPSKeys.h>
#endif

// Only model fetches use this network signal. Capture and installed models work offline.
static atomic_bool unmetered;
static bool mayDownload(void) {
    static nw_path_monitor_t monitor;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        monitor = nw_path_monitor_create();
        nw_path_monitor_set_queue(monitor, dispatch_get_global_queue(QOS_CLASS_UTILITY, 0));
        nw_path_monitor_set_update_handler(monitor, ^(nw_path_t path) {
            bool allowed = nw_path_get_status(path) == nw_path_status_satisfied &&
                !nw_path_is_expensive(path) && !nw_path_uses_interface_type(path, nw_interface_type_cellular);
            if (@available(macOS 10.15, iOS 13, *)) {
                allowed = allowed && !nw_path_is_constrained(path);
            }
            atomic_store(&unmetered, allowed);
        });
        nw_path_monitor_start(monitor);
    });
    return atomic_load(&unmetered);
}

#if TARGET_OS_IOS
static atomic_bool batteryOK;
static bool powerAvailable(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        dispatch_async(dispatch_get_main_queue(), ^{
            UIDevice *dev = UIDevice.currentDevice;
            dev.batteryMonitoringEnabled = YES;
            void (^refresh)(NSNotification *) = ^(NSNotification *note) {
                atomic_store(&batteryOK, dev.batteryState == UIDeviceBatteryStateCharging ||
                    dev.batteryState == UIDeviceBatteryStateFull || dev.batteryLevel >= 0.2);
            };
            for (NSNotificationName name in @[UIDeviceBatteryStateDidChangeNotification,UIDeviceBatteryLevelDidChangeNotification]) {
                [NSNotificationCenter.defaultCenter addObserverForName:name object:nil queue:NSOperationQueue.mainQueue usingBlock:refresh];
            }
            refresh(nil);
        });
    });
    return atomic_load(&batteryOK);
}
#else
static bool powerAvailable(void) {
    CFTypeRef info = IOPSCopyPowerSourcesInfo();
    if (!info) return false;
    CFStringRef source = IOPSGetProvidingPowerSourceType(info);
    bool pluggedIn = source && CFEqual(source, CFSTR(kIOPSACPowerValue));
    CFRelease(info);
    return pluggedIn;
}

static id<NSObject> recordingActivity = nil;
void yonder_recording_activity(bool active) {
    @autoreleasepool {
        @synchronized ([NSProcessInfo processInfo]) {
            if (active) {
                if (!recordingActivity) {
                    recordingActivity = [[NSProcessInfo processInfo]
                        beginActivityWithOptions:NSActivityUserInitiated
                        reason:@"Active meeting recording"];
                }
            } else if (recordingActivity) {
                [[NSProcessInfo processInfo] endActivity:recordingActivity];
                recordingActivity = nil;
            }
        }
    }
}
#endif

// Flag bits correspond to the optional work a device can take on now.
unsigned yonder_edge_capacity(void) {
    @autoreleasepool {
        NSProcessInfo *process = NSProcessInfo.processInfo;
        bool network = mayDownload();
        bool power = powerAvailable();
        if (process.thermalState >= NSProcessInfoThermalStateSerious) return 0;
        if (@available(macOS 12, iOS 9, *)) {
            if (process.lowPowerModeEnabled) return 0;
        }
        unsigned mask = 0;
#if TARGET_OS_IOS
        if (!power || os_proc_available_memory() < 512ULL * 1024 * 1024) return 0;
#else
        vm_statistics64_data_t stats;
        mach_msg_type_number_t count = HOST_VM_INFO64_COUNT;
        mach_port_t port = mach_host_self();
        kern_return_t result = host_statistics64(port, HOST_VM_INFO64, (host_info64_t)&stats, &count);
        mach_port_deallocate(mach_task_self(), port);
        if (result != KERN_SUCCESS) return 0;
        uint64_t available = (stats.free_count + (uint64_t)stats.inactive_count) * vm_page_size;
        if (available < 768ULL * 1024 * 1024) return 0;
        double load;
        if (power && process.physicalMemory >= 16000000000ULL && available >= 5ULL * 1024 * 1024 * 1024 &&
            getloadavg(&load, 1) == 1 && load < (double)process.activeProcessorCount * 0.65) mask |= 2;
#endif
        return mask | 1 | (network && power ? 4 : 0);
    }
}
