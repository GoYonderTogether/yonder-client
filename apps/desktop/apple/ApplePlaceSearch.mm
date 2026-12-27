#import <MapKit/MapKit.h>

typedef void (*SearchReply)(void *, const char *);

static NSArray *placeResults(NSArray<MKMapItem *> *items) {
    NSMutableArray *results = [NSMutableArray array];
    for (MKMapItem *item in items) {
        if (item.isCurrentLocation || !item.name.length) continue;
        CLLocation *location;
        NSString *address;
        if (@available(iOS 26.0, macOS 26.0, *)) {
            location = item.location;
            address = item.address.fullAddress;
        } else {
            location = item.placemark.location;
            address = item.placemark.title;
        }
        if (!location || !CLLocationCoordinate2DIsValid(location.coordinate)) continue;
        [results addObject:@{@"name": item.name, @"address": address ?: @"",
                             @"latitude": @(location.coordinate.latitude),
                             @"longitude": @(location.coordinate.longitude)}];
        if (results.count == 10) break;
    }
    return results;
}

// An optional region is a ranking hint. This never requests a location fix.
extern "C" void yonder_search_places(const char *query, bool centered, double latitude, double longitude,
                                     void *context, SearchReply reply) {
    NSString *text = [NSString stringWithUTF8String:query];
    dispatch_async(dispatch_get_main_queue(), ^{
        MKLocalSearchRequest *request = [MKLocalSearchRequest new];
        request.naturalLanguageQuery = text;
        if (centered) {
            request.region = MKCoordinateRegionMakeWithDistance(CLLocationCoordinate2DMake(latitude, longitude),
                                                                 10000, 10000);
        }
        MKLocalSearch *search = [[MKLocalSearch alloc] initWithRequest:request];
        // MapKit completion and timeout both run on main. Release Rust context exactly once.
        __block BOOL finished = NO;
        [search startWithCompletionHandler:^(MKLocalSearchResponse *response, NSError *error) {
            if (finished) return;
            finished = YES;
            if ([error.domain isEqualToString:MKErrorDomain] && error.code == MKErrorPlacemarkNotFound) {
                reply(context, "[]");
                return;
            }
            if (error || !response) {
                reply(context, nullptr);
                return;
            }
            NSData *data = [NSJSONSerialization dataWithJSONObject:placeResults(response.mapItems) options:0 error:nil];
            NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
            reply(context, json.UTF8String);
        }];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 12 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            if (finished) return;
            finished = YES;
            [search cancel];
            reply(context, nullptr);
        });
    });
}
