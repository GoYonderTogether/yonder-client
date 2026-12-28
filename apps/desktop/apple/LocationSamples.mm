#import <CoreLocation/CoreLocation.h>
#import <UIKit/UIKit.h>
#include <cmath>

// In-memory lease. Core Location is never asked for permission or a precision upgrade.
// No wakeups beyond the modes the host already has. A suspended WebView cannot renew.
@interface YonderLocationSamples : NSObject <CLLocationManagerDelegate>
@property(nonatomic, copy) NSString *lease;
@property(nonatomic, strong) CLLocationManager *manager;
@property(nonatomic, strong) NSMutableArray<NSDictionary *> *samples;
@property(nonatomic) BOOL recording;
@property(nonatomic) NSTimeInterval started, expires, last;
@property(nonatomic) CLAccuracyAuthorization precision;
@end

static YonderLocationSamples *collector;

@implementation YonderLocationSamples
- (void)stop {
    [self.manager stopUpdatingLocation];
    [self.manager stopMonitoringVisits];
    self.manager.delegate = nil;
    if (collector == self) collector = nil;
}
- (BOOL)allowed {
    CLAuthorizationStatus status = self.manager.authorizationStatus;
    return (status == kCLAuthorizationStatusAuthorizedAlways || status == kCLAuthorizationStatusAuthorizedWhenInUse)
        && self.manager.accuracyAuthorization == self.precision;
}
- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
    if (![self allowed]) [self stop];
}
- (void)store:(CLLocationCoordinate2D)point accuracy:(double)accuracy date:(NSDate *)date {
    if (self != collector || ![self allowed] || NSProcessInfo.processInfo.systemUptime >= self.expires) {
        [self stop];
        return;
    }
    const NSTimeInterval t = date.timeIntervalSince1970;
    if (t < self.started || t > NSDate.date.timeIntervalSince1970 || !CLLocationCoordinate2DIsValid(point) ||
        !std::isfinite(accuracy) || accuracy < 0 || t - self.last < (self.recording ? 5 : 30)) return;
    self.last = t;
    [self.samples addObject:@{@"latitude": @(point.latitude), @"longitude": @(point.longitude),
        @"horizontalAccuracyMeters": @(accuracy), @"acquiredAtMs": @((int64_t)(t * 1000))}];
    if (self.samples.count > 100) [self.samples removeObjectAtIndex:0];
}
- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
    for (CLLocation *point in locations) [self store:point.coordinate accuracy:point.horizontalAccuracy date:point.timestamp];
}
- (void)locationManager:(CLLocationManager *)manager didVisit:(CLVisit *)visit {
    if (!self.recording) {
        [self store:visit.coordinate accuracy:visit.horizontalAccuracy date:visit.arrivalDate];
        [self store:visit.coordinate accuracy:visit.horizontalAccuracy date:visit.departureDate];
    }
}
- (void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {
    if (error.code == kCLErrorDenied) [self stop];
}
@end

extern "C" void yonder_location_samples(const char *key, int32_t mode, void *ctx, void (*reply)(void *, const char *)) {
    NSString *lease = [NSString stringWithUTF8String:key];
    dispatch_async(dispatch_get_main_queue(), ^{
        NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
        if (collector && (![collector allowed] || now >= collector.expires)) [collector stop];
        if (mode && ![collector.lease isEqualToString:lease]) {
            [collector stop];
            if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
                reply(ctx, nullptr); return;
            }
            YonderLocationSamples *next = [YonderLocationSamples new];
            next.manager = [CLLocationManager new];
            next.precision = next.manager.accuracyAuthorization;
            if (![next allowed]) { reply(ctx, nullptr); return; }
            next.lease = lease;
            next.recording = mode == 2;
            next.started = NSDate.date.timeIntervalSince1970;
            next.samples = [NSMutableArray array];
            next.manager.delegate = next;
            next.manager.desiredAccuracy = next.precision == CLAccuracyAuthorizationReducedAccuracy ?
                kCLLocationAccuracyReduced : (next.recording ? kCLLocationAccuracyNearestTenMeters : kCLLocationAccuracyHundredMeters);
            collector = next;
            if (next.recording) {
                next.manager.distanceFilter = 10;
                [next.manager startUpdatingLocation];
            } else if (next.manager.authorizationStatus == kCLAuthorizationStatusAuthorizedAlways) {
                [next.manager startMonitoringVisits];
            }
        }
        if (![collector.lease isEqualToString:lease]) { reply(ctx, nullptr); return; }
        if (mode) {
            collector.expires = now + 120;
            if (!collector.recording && NSDate.date.timeIntervalSince1970 - collector.last >= 900) {
                [collector.manager requestLocation];
            }
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 120 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
                if (collector && NSProcessInfo.processInfo.systemUptime >= collector.expires) [collector stop];
            });
        }
        NSData *data = [NSJSONSerialization dataWithJSONObject:@{@"samples":collector.samples} options:0 error:nil];
        [collector.samples removeAllObjects];
        if (!mode) [collector stop];
        NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
        reply(ctx, json.UTF8String);
    });
}
