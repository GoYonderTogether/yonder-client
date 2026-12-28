#pragma once
#import <CoreLocation/CoreLocation.h>
#import <Photos/Photos.h>

#if TARGET_OS_IOS
#import <UIKit/UIKit.h>

// PhotoKit may return a transform on UIImage that is absent from its raw CGImage.
// Bake it into the requested-size pixels before ImageIO strips metadata.
static inline UIImage *YonderUprightPhoto(UIImage *image) {
    if (image.imageOrientation == UIImageOrientationUp || !image.CGImage) return image;
    UIGraphicsImageRendererFormat *format = [UIGraphicsImageRendererFormat defaultFormat];
    format.scale = image.scale;
    UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:image.size format:format];
    return [renderer imageWithActions:^(UIGraphicsImageRendererContext *) {
        [image drawAtPoint:CGPointZero];
    }];
}
#endif

// Per page, newest first. Only the anchor's existing photo id can leave the device.
struct YonderPhotoAnchor {
    NSString *identifier;
    NSDate *date;
    CLLocation *place;
};

static inline void YonderDescribePhoto(NSMutableDictionary *photo, PHAsset *asset, YonderPhotoAnchor &anchor)
    API_AVAILABLE(macos(10.15), ios(13.0)) {
    PHAssetMediaSubtype types = asset.mediaSubtypes;
    NSMutableArray<NSString *> *traits = [NSMutableArray array];
    if (types & PHAssetMediaSubtypePhotoScreenshot) [traits addObject:@"screenshot"];
    if (types & PHAssetMediaSubtypePhotoLive) [traits addObject:@"live"];
    if (types & PHAssetMediaSubtypePhotoPanorama) [traits addObject:@"panorama"];
    if (types & PHAssetMediaSubtypePhotoDepthEffect) [traits addObject:@"depth"];
    if (types & PHAssetMediaSubtypePhotoHDR) [traits addObject:@"hdr"];
    if (asset.playbackStyle == PHAssetPlaybackStyleImageAnimated) [traits addObject:@"animation"];
    if (asset.burstIdentifier.length) [traits addObject:@"burst"];
    if (asset.favorite) [traits addObject:@"favorite"];
    if (asset.sourceType & PHAssetSourceTypeCloudShared) [traits addObject:@"shared"];
    if (asset.sourceType & PHAssetSourceTypeiTunesSynced) [traits addObject:@"synced"];
    if (traits.count) photo[@"traits"] = traits;

    // Use only the granted asset's recorded location. Neither a screenshot nor HDR alone
    // establishes camera capture. A missing or imprecise location cannot connect two images.
    PHAssetMediaSubtype camera = PHAssetMediaSubtypePhotoLive | PHAssetMediaSubtypePhotoPanorama |
        PHAssetMediaSubtypePhotoDepthEffect;
    if ((types & PHAssetMediaSubtypePhotoScreenshot) || (!(types & camera) && !asset.burstIdentifier.length)) return;
    NSDate *date = asset.creationDate;
    CLLocation *place = asset.location;
    if (!date || !place || !(place.horizontalAccuracy >= 0 && place.horizontalAccuracy <= 200)) return;
    if (anchor.date) {
        NSTimeInterval age = [anchor.date timeIntervalSinceDate:date];
        if (age >= 0 && age <= 1800 && [anchor.place distanceFromLocation:place] <= 200) {
            photo[@"nearbyPhotoId"] = anchor.identifier;
            return;
        }
    }
    anchor = {asset.localIdentifier, date, place};
}
