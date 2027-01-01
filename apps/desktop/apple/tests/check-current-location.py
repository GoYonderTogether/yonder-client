"""Exercise the shared iOS and macOS fix delegate on macOS, offline with a synthetic manager."""
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

source = (Path(__file__).resolve().parents[1] / "PlaceReminder.mm").read_text()


def section(start, end):
    return source[source.index(start):source.index(end, source.index(start))]


# Compile just the single-fix entry point and its dependencies, without UIKit.
driver = r"""
#import <Foundation/Foundation.h>
#import <CoreLocation/CoreLocation.h>
#include <cassert>
#include <cmath>

@interface UIApplication : NSObject
@property NSInteger applicationState;
@property BOOL isActive;
+ (instancetype)sharedApplication;
@end
@implementation UIApplication
+ (instancetype)sharedApplication { static UIApplication *app = [UIApplication new]; return app; }
@end
#if TEST_MAC
#define NSApp UIApplication.sharedApplication
#else
constexpr NSInteger UIApplicationStateActive = 0;
static NSString *UIApplicationWillResignActiveNotification = @"inactive";
static NSString *UIApplicationDidEnterBackgroundNotification = @"background";

#endif
static int prompts;
static BOOL servicesEnabled;
static CLAuthorizationStatus permission = kCLAuthorizationStatusAuthorizedAlways;
static CLAccuracyAuthorization precision = CLAccuracyAuthorizationFullAccuracy;
@interface TestManager : NSObject
+ (BOOL)locationServicesEnabled;
@property(nonatomic, weak) id delegate;
@property CLLocationAccuracy desiredAccuracy;
@property int starts, singles, stops;
@end
@implementation TestManager
+ (BOOL)locationServicesEnabled { return servicesEnabled; }
- (CLAuthorizationStatus)authorizationStatus { return permission; }
- (CLAccuracyAuthorization)accuracyAuthorization { return precision; }
- (void)requestWhenInUseAuthorization { prompts++; }
- (void)startUpdatingLocation { _starts++; }
- (void)requestLocation { _singles++; }
- (void)stopUpdatingLocation { _stops++; }
@end
@protocol TestDelegate <NSObject>
@end

static dispatch_block_t timeout;
static void later(dispatch_time_t, dispatch_queue_t, dispatch_block_t block) { timeout = [block copy]; }
static void now(dispatch_queue_t, dispatch_block_t block) { block(); }
#define dispatch_after later
#define dispatch_async now
#define CLLocationManager TestManager
#define CLLocationManagerDelegate TestDelegate
#undef TARGET_OS_OSX
#define TARGET_OS_OSX TEST_MAC
typedef void (*PlaceReply)(void *, int32_t);
#define kCLAuthorizationStatusAuthorizedWhenInUse ((CLAuthorizationStatus)4)
"""

production = (
    section("static bool authorized(", 'extern "C" void yonder_apple_current_address')
    + section('extern "C" int32_t yonder_apple_location_status(', '\n#if !TARGET_OS_OSX\nextern "C" void yonder_ios_prepare_place_reminder')
)

cases = r"""
struct Receipt { int calls, code; int64_t time; bool reduced; };
static void receive(void *context, int32_t code, double, double, double, int64_t time, bool reduced) {
    auto &r = *static_cast<Receipt *>(context);
    r = {r.calls + 1, code, time, reduced};
}

static CLLocation *sample(double seconds, double accuracy = 5) {
    return [[CLLocation alloc] initWithCoordinate:CLLocationCoordinate2DMake(1, 2) altitude:0
        horizontalAccuracy:accuracy verticalAccuracy:1 timestamp:[NSDate dateWithTimeIntervalSinceNow:seconds]];
}

int main() {
    @autoreleasepool {
        const auto start = static_cast<int64_t>(NSDate.date.timeIntervalSince1970 * 1000) - 1000;
        Receipt r{};
        auto begin = [&](int64_t at) {
            r = {};
            yonder_apple_current_location(at, &r, receive);
            return pendingFix;
        };
        auto done = [&](TestManager *manager, int code) {
            timeout(); // a late timer must never deliver a second result
            assert(!pendingFix && !manager.delegate && manager.stops == 1);
            assert(r.calls == 1 && r.code == code && (code == 0 || r.time == 0));
        };

#if TEST_MAC
        assert(!yonder_mac_location_enabled());
        servicesEnabled = YES;
        assert(yonder_mac_location_enabled());
        auto prepare = []() {
            static int result;
            result = -1;
            yonder_apple_prepare_location(nullptr, [](void *, int32_t status) { result = status; });
            return &result;
        };
        permission = kCLAuthorizationStatusNotDetermined;
        assert(yonder_apple_location_status() == 0);
        assert(!begin(start) && r.code == 1 && prompts == 0);
        assert(*prepare() == 4 && !prompts); // inactive app cannot request permission
        NSApp.isActive = YES;
        auto status = prepare();
        assert(*status == -1 && prompts == 1);
        timeout();
        assert(*status == 4 && !pendingAuthorization);
        status = prepare();
        permission = kCLAuthorizationStatusDenied;
        [pendingAuthorization locationManagerDidChangeAuthorization:pendingAuthorization.manager];
        assert(*status == 1 && yonder_apple_location_status() == 3);
        assert(*prepare() == 1 && prompts == 2);
        permission = kCLAuthorizationStatusNotDetermined;
        status = prepare();
        permission = kCLAuthorizationStatusAuthorized;
        [pendingAuthorization locationManagerDidChangeAuthorization:pendingAuthorization.manager];
        assert(*status == 0 && prompts == 3 && yonder_apple_location_status() == 1);
        assert(*prepare() == 0 && prompts == 3);
        NSApp.isActive = NO; // an addressed command may arrive after another app gains focus
#endif
        auto request = begin(start);
        auto manager = request.manager;
        assert(manager.starts == 1 && !manager.singles);
        Receipt busy{};
        yonder_apple_current_location(start, &busy, receive);
        assert(busy.calls == 1 && busy.code == 4 && pendingFix == request);
        [request locationManager:manager didUpdateLocations:@[sample(-2)]];
        [request locationManager:manager didFailWithError:
            [NSError errorWithDomain:kCLErrorDomain code:kCLErrorLocationUnknown userInfo:nil]];
        [request locationManager:manager didUpdateLocations:@[sample(-0.5, -1), sample(5)]];
        assert(!r.calls && !manager.stops);
        CLLocation *fresh = sample(-0.25);
        [request locationManager:manager didUpdateLocations:@[sample(-2), fresh]];
        assert(r.calls == 1 && !r.reduced && r.time == (int64_t)(fresh.timestamp.timeIntervalSince1970 * 1000));
        [request locationManager:manager didUpdateLocations:@[fresh]];
        done(manager, 0);

        request = begin(start);
        [request locationManager:request.manager didUpdateLocations:@[sample(-2)]];
        assert(!r.calls);
        done(request.manager, 6);

#if !TEST_MAC
        request = begin(start);
        [NSNotificationCenter.defaultCenter postNotificationName:UIApplicationWillResignActiveNotification object:nil];
        done(request.manager, 4);
        UIApplication.sharedApplication.applicationState = 1;
        assert(!begin(start) && r.calls == 1 && r.code == 4);
        UIApplication.sharedApplication.applicationState = UIApplicationStateActive;
#endif

        request = begin(start);
        [request locationManager:request.manager didFailWithError:
            [NSError errorWithDomain:kCLErrorDomain code:kCLErrorNetwork userInfo:nil]];
        done(request.manager, 5);

        request = begin(start);
        permission = kCLAuthorizationStatusDenied;
        [request locationManagerDidChangeAuthorization:request.manager];
        done(request.manager, 1);
        assert(!begin(start) && r.calls == 1 && r.code == 1);
        permission = kCLAuthorizationStatusAuthorizedAlways;

        request = begin(start);
        precision = CLAccuracyAuthorizationReducedAccuracy;
        [request locationManagerDidChangeAuthorization:request.manager];
        done(request.manager, 4);
        request = begin(start);
        assert(request.manager.desiredAccuracy == kCLLocationAccuracyReduced);
        [request locationManager:request.manager didUpdateLocations:@[fresh]];
        done(request.manager, 0);
        assert(r.reduced);

#if TEST_MAC
        assert(!begin(0) && r.code == 4 && prompts == 3);
        assert(yonder_apple_location_status() == 2);
#else
        request = begin(0); // manual place capture can still accept a recent cached fix
        assert(!request.manager.starts && request.manager.singles == 1);
        [request locationManager:request.manager didUpdateLocations:@[sample(-2)]];
        done(request.manager, 0);
        assert(r.time < start);
#endif
    }
}
"""

with TemporaryDirectory(prefix="location-fixture-") as folder:
    binary = Path(folder) / "check"
    for mac in (0, 1):
        run(["clang++", "-std=c++17", "-fobjc-arc", "-Wall", "-Werror", f"-DTEST_MAC={mac}",
             "-x", "objective-c++", "-", "-framework", "Foundation", "-framework", "CoreLocation", "-o", binary],
            input=driver + production + cases, text=True, check=True)
        run([binary], check=True)
