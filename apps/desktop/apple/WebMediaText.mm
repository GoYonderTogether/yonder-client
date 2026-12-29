#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <Vision/Vision.h>

// The caller owns this already-downloaded cache file. This path never contacts Photos.
extern "C" char *yonder_web_media_text(const char *path) {
    @autoreleasepool {
        if (@available(macOS 10.15, iOS 13.0, *)) {
            NSURL *url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
            CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)url, nullptr);
            if (!src) return nullptr;
            NSDictionary *options = @{
                (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
                (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform: @YES,
                (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize: @2048,
            };
            CGImageRef image = CGImageSourceCreateThumbnailAtIndex(src, 0, (__bridge CFDictionaryRef)options);
            CFRelease(src);
            if (!image) return nullptr;
            VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:image options:@{}];
            CGImageRelease(image);
            VNRecognizeTextRequest *request = [VNRecognizeTextRequest new];
            request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
            if (@available(macOS 12.0, iOS 15.0, *)) {
                NSArray *supported = [request supportedRecognitionLanguagesAndReturnError:nullptr];
                NSMutableArray *languages = [NSMutableArray array];
                for (NSString *language in @[@"zh-Hans", @"zh-Hant", @"en-US"]) {
                    if ([supported containsObject:language]) [languages addObject:language];
                }
                if (languages.count) request.recognitionLanguages = languages;
            }
            if (![handler performRequests:@[request] error:nullptr]) return nullptr;
            NSMutableArray *lines = [NSMutableArray array];
            for (VNRecognizedTextObservation *observation in request.results) {
                NSString *line = [observation topCandidates:1].firstObject.string;
                if (line.length) [lines addObject:line];
                if (lines.count >= 500) break;
            }
            return strdup([lines componentsJoinedByString:@"\n"].UTF8String);
        }
        return nullptr;
    }
}
