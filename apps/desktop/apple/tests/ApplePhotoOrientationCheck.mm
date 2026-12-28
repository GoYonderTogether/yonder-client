#import "../ApplePhotoContext.h"
#include <cassert>

// Run on an iOS simulator. Each quadrant has a different gray level.
int main() {
    @autoreleasepool {
        unsigned char pixels[120 * 80];
        for (int y = 0; y < 80; ++y)
            for (int x = 0; x < 120; ++x)
                pixels[y * 120 + x] = 32 + 64 * ((x >= 60) + 2 * (y >= 40));
        CGColorSpaceRef gray = CGColorSpaceCreateDeviceGray();
        CGContextRef source = CGBitmapContextCreate(pixels, 120, 80, 8, 120, gray, kCGImageAlphaNone);
        CGImageRef raw = CGBitmapContextCreateImage(source);
        const UIImageOrientation orientations[] = {
            UIImageOrientationUp, UIImageOrientationUpMirrored, UIImageOrientationDown,
            UIImageOrientationDownMirrored, UIImageOrientationLeftMirrored, UIImageOrientationRight,
            UIImageOrientationRightMirrored, UIImageOrientationLeft,
        };
        const char *expected[] = {"0123", "1032", "3210", "2301", "0213", "2031", "3120", "1302"};
        for (int i = 0; i < 8; ++i) {
            UIImage *input = [UIImage imageWithCGImage:raw scale:2 orientation:orientations[i]];
            UIImage *output = YonderUprightPhoto(input);
            assert(output.imageOrientation == UIImageOrientationUp && output.scale == 2);
            assert(YonderUprightPhoto(output) == output);
            assert(i != 0 || input == output);
            size_t w = CGImageGetWidth(output.CGImage), h = CGImageGetHeight(output.CGImage);
            assert(w == (i < 4 ? 120 : 80) && h == (i < 4 ? 80 : 120));
            unsigned char result[120 * 80] = {};
            CGContextRef dest = CGBitmapContextCreate(result, w, h, 8, w, gray, kCGImageAlphaNone);
            CGContextDrawImage(dest, CGRectMake(0, 0, w, h), output.CGImage);
            for (int j = 0; j < 4; ++j) {
                size_t x = j % 2 ? w - 20 : 20, y = j / 2 ? h - 20 : 20;
                assert(result[y * w + x] / 64 == expected[i][j] - '0');
            }
            CGContextRelease(dest);
        }
        CGImageRelease(raw);
        CGContextRelease(source);
        CGColorSpaceRelease(gray);
    }
}
