// Synthetic results only. Never starts a search or reads the device location.
#import "../ApplePlaceSearch.mm"
#include <cassert>

int main() {
    @autoreleasepool {
        if (@available(macOS 26.0, *)) {
            CLLocation *center = [[CLLocation alloc] initWithLatitude:10.25 longitude:-20.5];
            MKAddress *address = [[MKAddress alloc] initWithFullAddress:@"示例路 1 号" shortAddress:nil];
            MKMapItem *item = [[MKMapItem alloc] initWithLocation:center address:address];
            item.name = @"示例店";
            NSMutableArray *items = [NSMutableArray arrayWithObject:[MKMapItem mapItemForCurrentLocation]];
            for (int i = 0; i < 12; ++i) [items addObject:item];
            NSArray *results = placeResults(items);
            assert(results.count == 10);
            assert([results[0][@"name"] isEqual:@"示例店"]);
            assert([results[0][@"address"] isEqual:@"示例路 1 号"]);
            assert([results[0][@"latitude"] isEqual:@10.25]);
            assert([results[0][@"longitude"] isEqual:@(-20.5)]);
        }
    }
}
