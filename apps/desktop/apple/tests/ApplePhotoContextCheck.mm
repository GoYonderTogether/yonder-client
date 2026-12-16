#import "../ApplePhotoContext.h"
#include <cassert>

// No Photos access: only the properties that listPhotos reads.
@interface PhotoFixture : NSObject
@property NSString *localIdentifier;
@property NSDate *creationDate;
@property CLLocation *location;
@property PHAssetMediaSubtype mediaSubtypes;
@property PHAssetPlaybackStyle playbackStyle;
@property PHAssetSourceType sourceType;
@property NSString *burstIdentifier;
@property(getter=isFavorite) BOOL favorite;
@end
@implementation PhotoFixture
@end

int main() {
    @autoreleasepool {
        YonderPhotoAnchor page = {};
        auto describe = [&](NSString *identifier, PHAssetMediaSubtype types, int age, double latitude, double accuracy,
                            PHAssetPlaybackStyle playback = PHAssetPlaybackStyleImage) {
            PhotoFixture *photo = [PhotoFixture new];
            photo.localIdentifier = identifier;
            photo.mediaSubtypes = types;
            photo.playbackStyle = playback;
            photo.creationDate = [NSDate dateWithTimeIntervalSince1970:10000 - age];
            photo.location = [[CLLocation alloc] initWithCoordinate:CLLocationCoordinate2DMake(latitude, 0)
                altitude:0 horizontalAccuracy:accuracy verticalAccuracy:-1 timestamp:photo.creationDate];
            NSMutableDictionary *row = [NSMutableDictionary dictionary];
            YonderDescribePhoto(row, (PHAsset *)photo, page);
            return row;
        };
        NSDictionary *animated = describe(@"animated", PHAssetMediaSubtypeNone, 0, 0, 20, PHAssetPlaybackStyleImageAnimated);
        assert([animated[@"traits"] isEqual:@[@"animation"]]);
        auto live = PHAssetMediaSubtypePhotoLive;
        assert(describe(@"unknown", PHAssetMediaSubtypeNone, 0, 0, 20).count == 0);
        assert(describe(@"first", live, 0, 0, 200).count == 1);
        assert([describe(@"screen", PHAssetMediaSubtypePhotoScreenshot, 1, 0, 10)[@"traits"] isEqual:@[@"screenshot"]]);
        assert(describe(@"missing", live, 2, 0, -1)[@"nearbyPhotoId"] == nil);
        assert(describe(@"rough", live, 3, 0, 201)[@"nearbyPhotoId"] == nil);
        NSDictionary *near = describe(@"near", PHAssetMediaSubtypePhotoDepthEffect, 1800, 0.001, 30);
        assert(near.count == 2 && [near[@"nearbyPhotoId"] isEqual:@"first"]);
        assert(describe(@"late", live, 1801, 0, 20)[@"nearbyPhotoId"] == nil);
        assert(describe(@"far", live, 1802, 0.003, 20)[@"nearbyPhotoId"] == nil);
        page = {};
        assert(describe(@"new-page", live, 1803, 0.003, 20)[@"nearbyPhotoId"] == nil);
    }
}
