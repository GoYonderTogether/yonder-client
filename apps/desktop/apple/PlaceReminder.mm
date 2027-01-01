#import <CoreLocation/CoreLocation.h>
#import <Contacts/Contacts.h>
#import <MapKit/MapKit.h>
#if TARGET_OS_OSX
#import <AppKit/AppKit.h>
#else
#import <UIKit/UIKit.h>
#endif
#import <UserNotifications/UserNotifications.h>
#include <cmath>

typedef void (*PlaceReply)(void *, int32_t);
#if !TARGET_OS_OSX
static NSString *const Identifier = @"yonder.local.place-reminder";
static const CLLocationDistance Radius = 200;
static bool adding = false;
static bool cancelled = false;
static unsigned authorizationEpoch = 0;
#endif

static bool authorized(CLAuthorizationStatus status) {
#if TARGET_OS_OSX
    return status == kCLAuthorizationStatusAuthorized;
#else
    return status == kCLAuthorizationStatusAuthorizedWhenInUse || status == kCLAuthorizationStatusAuthorizedAlways;
#endif
}

static CLAuthorizationStatus locationPermission(CLLocationManager *manager) {
    if (@available(macOS 11.0, *)) return manager.authorizationStatus;
    return kCLAuthorizationStatusRestricted;
}

static CLAccuracyAuthorization locationAccuracy(CLLocationManager *manager) {
    if (@available(macOS 11.0, *)) return manager.accuracyAuthorization;
    return CLAccuracyAuthorizationReducedAccuracy;
}

static bool activeForPrompt() {
#if TARGET_OS_OSX
    return NSApp.isActive;
#else
    return UIApplication.sharedApplication.applicationState == UIApplicationStateActive;
#endif
}

static bool canReadFix() {
#if TARGET_OS_OSX
    // An already authorized Mac can answer an addressed command while another app has focus.
    return true;
#else
    return activeForPrompt();
#endif
}

// Only the single-fix command can request an address. No sampling or batch geocoding.
extern "C" void yonder_apple_current_address(double latitude, double longitude, uint64_t timeoutMs, void *context,
    void (*reply)(void *, const char *)) {
    dispatch_async(dispatch_get_main_queue(), ^{
        CLLocationManager *manager = [CLLocationManager new];
        if (!canReadFix() ||
            !authorized(locationPermission(manager)) ||
            locationAccuracy(manager) != CLAccuracyAuthorizationFullAccuracy) {
            reply(context, nullptr);
            return;
        }
        CLLocation *point = [[CLLocation alloc] initWithLatitude:latitude longitude:longitude];
        __block bool done = false;
        void (^finish)(NSString *) = ^(NSString *address) {
            if (done) return;
            done = true;
            NSArray *parts = [address componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
            NSString *line = [[parts componentsJoinedByString:@" "] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet];
            reply(context, line.length && line.length <= 240 &&
                canReadFix() && authorized(locationPermission(manager)) &&
                locationAccuracy(manager) == CLAccuracyAuthorizationFullAccuracy ? line.UTF8String : nullptr);
        };
        dispatch_time_t deadline = dispatch_time(DISPATCH_TIME_NOW, timeoutMs * NSEC_PER_MSEC);
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 260000 || __MAC_OS_X_VERSION_MAX_ALLOWED >= 260000
        if (@available(iOS 26.0, macOS 26.0, *)) {
            MKReverseGeocodingRequest *request = [[MKReverseGeocodingRequest alloc] initWithLocation:point];
            if (!request) { finish(nil); return; }
            [request getMapItemsWithCompletionHandler:^(NSArray<MKMapItem *> *items, NSError *error) {
                dispatch_async(dispatch_get_main_queue(), ^{ finish(error ? nil : items.firstObject.address.fullAddress); });
            }];
            dispatch_after(deadline, dispatch_get_main_queue(), ^{
                if (!done) { finish(nil); [request cancel]; }
            });
            return;
        }
#endif
        CLGeocoder *geocoder = [CLGeocoder new];
        [geocoder reverseGeocodeLocation:point completionHandler:^(NSArray<CLPlacemark *> *places, NSError *error) {
            CNPostalAddress *postal = places.firstObject.postalAddress;
            finish(!error && postal ? [CNPostalAddressFormatter stringFromPostalAddress:postal
                style:CNPostalAddressFormatterStyleMailingAddress] : nil);
        }];
        dispatch_after(deadline, dispatch_get_main_queue(), ^{
            if (!done) { finish(nil); [geocoder cancelGeocode]; }
        });
    });
}

// Read-only Apple resource status. Do not request a fix, permission or an accuracy upgrade.
extern "C" int32_t yonder_apple_location_status(void) {
    __block int32_t status = 6;
    void (^check)(void) = ^{
        CLLocationManager *manager = [CLLocationManager new];
        CLAuthorizationStatus permission = locationPermission(manager);
        if (authorized(permission)) {
            status = locationAccuracy(manager) == CLAccuracyAuthorizationFullAccuracy ? 1 : 2;
            return;
        }
        switch (permission) {
            case kCLAuthorizationStatusNotDetermined: status = 0; break;
            case kCLAuthorizationStatusDenied: status = 3; break;
            case kCLAuthorizationStatusRestricted: status = 4; break;
            default: break;
        }
    };
    if (NSThread.isMainThread) check();
    else dispatch_sync(dispatch_get_main_queue(), check);
    return status;
}

@interface YonderPlaceAuthorization : NSObject <CLLocationManagerDelegate>
@property(nonatomic, strong) CLLocationManager *manager;
@property(nonatomic, copy) void (^finish)(int32_t);
@end

static YonderPlaceAuthorization *pendingAuthorization;

@implementation YonderPlaceAuthorization
- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
    CLAuthorizationStatus status = locationPermission(manager);
    if (status == kCLAuthorizationStatusNotDetermined || !self.finish) return;
    void (^reply)(int32_t) = self.finish;
    self.finish = nil;
    manager.delegate = nil;
    pendingAuthorization = nil;
    reply(authorized(status) ? 0 : 1);
}
@end

static void requestLocationPermission(void *context, PlaceReply reply) {
    if (!activeForPrompt() || pendingAuthorization) {
        reply(context, 4);
        return;
    }
    YonderPlaceAuthorization *pending = [YonderPlaceAuthorization new];
    pending.manager = [CLLocationManager new];
    CLAuthorizationStatus status = locationPermission(pending.manager);
    if (status != kCLAuthorizationStatusNotDetermined) {
        reply(context, authorized(status) ? 0 : 1);
        return;
    }
    pendingAuthorization = pending;
    pending.finish = ^(int32_t result) { reply(context, result); };
    pending.manager.delegate = pending;
    if (pendingAuthorization != pending) return;
    if (@available(macOS 11.0, *)) [pending.manager requestWhenInUseAuthorization];
#if TARGET_OS_OSX
    // The system prompt can outlive the requesting message. Never retain its callback indefinitely.
    __weak YonderPlaceAuthorization *weakPending = pending;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        YonderPlaceAuthorization *request = weakPending;
        if (!request || request != pendingAuthorization) return;
        request.manager.delegate = nil;
        pendingAuthorization = nil;
        request.finish(4);
        request.finish = nil;
    });
#endif
}

// A fix is strictly local, one shot, and never prompts for additional accuracy.
typedef void (*LocationReply)(void *, int32_t, double, double, double, int64_t, bool);
static const NSTimeInterval FixTimeout = 12;
static const NSTimeInterval MaxFixAge = 10;

@interface YonderLocationRequest : NSObject <CLLocationManagerDelegate>
@property(nonatomic, strong) CLLocationManager *manager;
@property(nonatomic, strong) id backgroundObserver;
@property(nonatomic, assign) void *context;
@property(nonatomic, assign) LocationReply reply;
@property(nonatomic, assign) CLAccuracyAuthorization accuracyMode;
@property(nonatomic, assign) int64_t requestedAtMs;
- (void)finish:(int32_t)status location:(CLLocation *)location;
@end

static YonderLocationRequest *pendingFix;

@implementation YonderLocationRequest
- (void)finish:(int32_t)status location:(CLLocation *)location {
    if (pendingFix != self) return;
    CLLocationManager *manager = self.manager;
    if (status == 0) {
        if (!authorized(locationPermission(manager))) status = 1;
        else if (locationAccuracy(manager) != self.accuracyMode) status = 4;
        else if (!canReadFix()) status = 4;
    }
    manager.delegate = nil;
    [manager stopUpdatingLocation]; // also cancels an outstanding requestLocation
    if (self.backgroundObserver) [NSNotificationCenter.defaultCenter removeObserver:self.backgroundObserver];
    self.backgroundObserver = nil;
    LocationReply callback = self.reply;
    void *context = self.context;
    bool approximate = self.accuracyMode == CLAccuracyAuthorizationReducedAccuracy;
    pendingFix = nil;
    if (status) {
        callback(context, status, 0, 0, 0, 0, false);
        return;
    }
    callback(context, 0, location.coordinate.latitude, location.coordinate.longitude, location.horizontalAccuracy,
        static_cast<int64_t>(location.timestamp.timeIntervalSince1970 * 1000),
        approximate);
}

- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
    // Use the newest fresh, usable fix. Never substitute the current clock for the OS timestamp.
    for (CLLocation *location in locations.reverseObjectEnumerator) {
        NSTimeInterval age = -location.timestamp.timeIntervalSinceNow;
        double timestamp = location.timestamp.timeIntervalSince1970;
        double accuracy = location.horizontalAccuracy;
        if (CLLocationCoordinate2DIsValid(location.coordinate) && std::isfinite(accuracy) && accuracy >= 0 &&
            std::isfinite(timestamp) && timestamp > 0 && timestamp <= 8.64e12 && age >= 0 && age <= MaxFixAge &&
            static_cast<int64_t>(timestamp * 1000) >= self.requestedAtMs) {
            [self finish:0 location:location];
            return;
        }
    }
    // Core Location may deliver a cached batch first. A device command needs a new sample.
    if (!self.requestedAtMs) [self finish:5 location:nil];
}

- (void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {
    if (!authorized(locationPermission(manager)) || error.code == kCLErrorDenied) [self finish:1 location:nil];
    else if (!self.requestedAtMs || ![error.domain isEqualToString:kCLErrorDomain] || error.code != kCLErrorLocationUnknown)
        [self finish:5 location:nil];
}

- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
    if (!authorized(locationPermission(manager))) [self finish:1 location:nil];
    else if (self.requestedAtMs && locationAccuracy(manager) != self.accuracyMode) [self finish:4 location:nil];
}
@end

#if TARGET_OS_OSX
// Called from an async command worker, never the AppKit main thread.
extern "C" bool yonder_mac_location_enabled(void) {
    return [CLLocationManager locationServicesEnabled];
}
#endif

extern "C" void yonder_apple_prepare_location(void *context, PlaceReply reply) {
    dispatch_async(dispatch_get_main_queue(), ^{ requestLocationPermission(context, reply); });
}

extern "C" void yonder_apple_current_location(int64_t requestedAtMs, void *context, LocationReply reply) {
    dispatch_async(dispatch_get_main_queue(), ^{
#if TARGET_OS_OSX
        if (requestedAtMs <= 0) { reply(context, 4, 0, 0, 0, 0, false); return; }
#endif
        if (!canReadFix() || pendingFix) {
            reply(context, 4, 0, 0, 0, 0, false);
            return;
        }
        CLLocationManager *manager = [CLLocationManager new];
        if (!authorized(locationPermission(manager))) {
            reply(context, 1, 0, 0, 0, 0, false);
            return;
        }
        YonderLocationRequest *request = [YonderLocationRequest new];
        request.context = context;
        request.reply = reply;
        request.manager = manager;
        request.accuracyMode = locationAccuracy(manager);
        request.requestedAtMs = requestedAtMs;
        pendingFix = request;
        __weak YonderLocationRequest *weakRequest = request;
#if !TARGET_OS_OSX
        request.backgroundObserver = [NSNotificationCenter.defaultCenter
            addObserverForName:(requestedAtMs ? UIApplicationWillResignActiveNotification : UIApplicationDidEnterBackgroundNotification)
            object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *) { [weakRequest finish:4 location:nil]; }];
#endif
        if (@available(macOS 11.0, *)) {
            manager.desiredAccuracy = request.accuracyMode == CLAccuracyAuthorizationReducedAccuracy
                ? kCLLocationAccuracyReduced : kCLLocationAccuracyBest;
        }
        manager.delegate = request;
        if (pendingFix != request) return;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, FixTimeout * NSEC_PER_SEC), dispatch_get_main_queue(),
            ^{ [weakRequest finish:6 location:nil]; });
        if (requestedAtMs) [manager startUpdatingLocation];
#if !TARGET_OS_OSX
        else [manager requestLocation];
#endif
    });
}

#if !TARGET_OS_OSX
extern "C" void yonder_ios_prepare_place_reminder(void *context, PlaceReply reply) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!activeForPrompt()) {
            reply(context, 4);
            return;
        }
        unsigned epoch = ++authorizationEpoch;
        UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
        [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound)
            completionHandler:^(BOOL granted, NSError *error) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    if (epoch != authorizationEpoch) reply(context, 4);
                    else if (error || !granted) reply(context, 2);
                    else requestLocationPermission(context, reply);
                });
            }];
    });
}

static bool isPlaceRequest(UNNotificationRequest *request) {
    return [request.identifier isEqualToString:Identifier] &&
           [request.trigger isKindOfClass:UNLocationNotificationTrigger.class];
}

extern "C" bool yonder_ios_is_place_notification(UNNotificationRequest *request) {
    return isPlaceRequest(request);
}

static void removePlaceReminder(UNUserNotificationCenter *center) {
    [center removePendingNotificationRequestsWithIdentifiers:@[Identifier]];
    [center removeDeliveredNotificationsWithIdentifiers:@[Identifier]];
}

// The legacy pending/cancel commands address one slot. Never replace an earlier reminder.
static void checkPlaceSlot(UNUserNotificationCenter *center, void (^finish)(int32_t)) {
    [center getPendingNotificationRequestsWithCompletionHandler:^(NSArray<UNNotificationRequest *> *requests) {
        for (UNNotificationRequest *request in requests) {
            if ([request.identifier isEqualToString:Identifier]) {
                finish(7);
                return;
            }
        }
        [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
            finish(settings.authorizationStatus == UNAuthorizationStatusAuthorized ? 0 : 2);
        }];
    }];
}

struct PlaceTrigger {
    bool entry, exit, repeats;
};

static constexpr PlaceTrigger placeTrigger(bool onExit) {
    return {!onExit, onExit, false};
}

static_assert(placeTrigger(false).entry && !placeTrigger(false).exit && !placeTrigger(false).repeats, "arrival once");
static_assert(!placeTrigger(true).entry && placeTrigger(true).exit && !placeTrigger(true).repeats, "departure once");

extern "C" void yonder_ios_schedule_place_transition(double latitude, double longitude, bool chinese, bool onExit,
                                                      void *context, PlaceReply reply) {
    dispatch_async(dispatch_get_main_queue(), ^{
        CLLocationCoordinate2D coordinate = CLLocationCoordinate2DMake(latitude, longitude);
        if (!std::isfinite(latitude) || !std::isfinite(longitude) || !CLLocationCoordinate2DIsValid(coordinate)) {
            reply(context, 3);
            return;
        }
        if (!activeForPrompt() || adding) {
            reply(context, 4);
            return;
        }
        adding = true;
        cancelled = false;
        UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
        checkPlaceSlot(center, ^(int32_t status) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (cancelled || !activeForPrompt()) {
                    adding = false;
                    reply(context, 4);
                    return;
                }
                if (status) {
                    adding = false;
                    reply(context, status);
                    return;
                }
                CLLocationManager *manager = [CLLocationManager new];
                if (!authorized(manager.authorizationStatus)) {
                    adding = false;
                    reply(context, 1);
                    return;
                }
                if (manager.accuracyAuthorization != CLAccuracyAuthorizationFullAccuracy) {
                    adding = false;
                    reply(context, 8);
                    return;
                }
                if (![CLLocationManager isMonitoringAvailableForClass:CLCircularRegion.class]) {
                    adding = false;
                    reply(context, 5);
                    return;
                }
                CLCircularRegion *region = [[CLCircularRegion alloc] initWithCenter:coordinate radius:Radius identifier:Identifier];
                const auto trigger = placeTrigger(onExit);
                region.notifyOnEntry = trigger.entry;
                region.notifyOnExit = trigger.exit;
                UNMutableNotificationContent *content = [UNMutableNotificationContent new];
                content.title = @"小未";
                content.body = onExit
                    ? (chinese ? @"这台设备已离开提醒区域。" : @"This device left the reminder area.")
                    : (chinese ? @"这台设备已进入提醒区域。" : @"This device entered the reminder area.");
                content.sound = UNNotificationSound.defaultSound;
                UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:Identifier content:content
                    trigger:[UNLocationNotificationTrigger triggerWithRegion:region repeats:trigger.repeats]];
                [center addNotificationRequest:request withCompletionHandler:^(NSError *error) {
                    dispatch_async(dispatch_get_main_queue(), ^{
                        if (cancelled) removePlaceReminder(UNUserNotificationCenter.currentNotificationCenter);
                        adding = false;
                        reply(context, cancelled ? 4 : error ? 5 : 0);
                    });
                }];
            });
        });
    });
}

extern "C" void yonder_ios_place_reminder_pending(void *context, PlaceReply reply) {
    [UNUserNotificationCenter.currentNotificationCenter getPendingNotificationRequestsWithCompletionHandler:
        ^(NSArray<UNNotificationRequest *> *requests) {
            for (UNNotificationRequest *request in requests) {
                if (isPlaceRequest(request)) {
                    reply(context, 1);
                    return;
                }
            }
            reply(context, 0);
        }];
}

extern "C" void yonder_ios_cancel_place_reminder(void *context, PlaceReply reply) {
    dispatch_async(dispatch_get_main_queue(), ^{
        cancelled = true;
        authorizationEpoch++;
        removePlaceReminder(UNUserNotificationCenter.currentNotificationCenter);
        reply(context, 0);
    });
}
#endif
