#import "AppleResourceBridge.h"
#import "ApplePhotoContext.h"
#import <BackgroundTasks/BackgroundTasks.h>
#import <CoreLocation/CoreLocation.h>
#import <ImageIO/ImageIO.h>
#import <Photos/Photos.h>
#import <Security/Security.h>
#import <UIKit/UIKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <dispatch/dispatch.h>

static NSString *const kPhotoCopyBGProcessingId = @"net.yonderbot.app.photo-sync.processing";
static NSString *const kPhotoCopyBGRefreshId = @"net.yonderbot.app.photo-sync.refresh";
static NSString *const kPhotoCopySessionId = @"net.yonderbot.app.photo-copy-upload";
static NSString *const kPhotoCopyDefaultsKey = @"YonderPhotoCopySyncConfig";
static NSString *const kPhotoCopyStatusKey = @"YonderPhotoCopySyncStatus";
static NSString *const kPhotoCopyKeychainService = @"net.yonderbot.app.photo-copy";
static NSString *const kPhotoCopyKeychainAccount = @"bearer-token";

static constexpr CGFloat kPhotoCopyMaxEdge = 1280.0;
static constexpr NSUInteger kPhotoCopyMaxBytes = 512 * 1024;
static constexpr NSUInteger kPhotoCopyBatchSize = 100;
static constexpr NSUInteger kPhotoCopyMaxScan = 500;
static constexpr NSTimeInterval kPhotoCopyWindowSec = 90.0 * 24.0 * 60.0 * 60.0;

static BOOL saveTokenToKeychain(NSString *token) {
    NSDictionary *query = @{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: kPhotoCopyKeychainService,
        (__bridge id)kSecAttrAccount: kPhotoCopyKeychainAccount,
    };
    SecItemDelete((__bridge CFDictionaryRef)query);
    if (token.length == 0) return YES;
    NSData *data = [token dataUsingEncoding:NSUTF8StringEncoding];
    NSDictionary *item = @{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: kPhotoCopyKeychainService,
        (__bridge id)kSecAttrAccount: kPhotoCopyKeychainAccount,
        (__bridge id)kSecAttrAccessible: (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        (__bridge id)kSecValueData: data,
    };
    return SecItemAdd((__bridge CFDictionaryRef)item, nullptr) == errSecSuccess;
}

static NSString *loadTokenFromKeychain(void) {
    NSDictionary *query = @{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: kPhotoCopyKeychainService,
        (__bridge id)kSecAttrAccount: kPhotoCopyKeychainAccount,
        (__bridge id)kSecReturnData: @YES,
        (__bridge id)kSecMatchLimit: (__bridge id)kSecMatchLimitOne,
    };
    CFTypeRef result = nullptr;
    if (SecItemCopyMatching((__bridge CFDictionaryRef)query, &result) != errSecSuccess || result == nullptr) {
        return nil;
    }
    NSData *data = (__bridge_transfer NSData *)result;
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

static void updateStatus(NSDictionary *patch) {
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    NSMutableDictionary *status = [[defaults dictionaryForKey:kPhotoCopyStatusKey] mutableCopy] ?: [NSMutableDictionary dictionary];
    [status addEntriesFromDictionary:patch];
    [defaults setObject:status forKey:kPhotoCopyStatusKey];
}

static NSDictionary *currentStatusSnapshot(void) {
    NSDictionary *config = [NSUserDefaults.standardUserDefaults dictionaryForKey:kPhotoCopyDefaultsKey];
    NSString *token = loadTokenFromKeychain();
    BOOL configured = config[@"apiBase"] != nil && config[@"connectionId"] != nil && token.length > 0;
    NSDictionary *stored = [NSUserDefaults.standardUserDefaults dictionaryForKey:kPhotoCopyStatusKey] ?: @{};
    return @{
        @"configured": @(configured),
        @"state": stored[@"state"] ?: @"idle",
        @"scanned": stored[@"scanned"] ?: @0,
        @"uploaded": stored[@"uploaded"] ?: @0,
        @"skipped": stored[@"skipped"] ?: @0,
        @"failed": stored[@"failed"] ?: @0,
        @"queued": stored[@"queued"] ?: @0,
        @"lastSyncAtMs": stored[@"lastSyncAtMs"] ?: @0,
        @"lastError": stored[@"lastError"] ?: @"",
    };
}

static NSURL *uploadCacheDir(void) {
    NSURL *caches = [NSFileManager.defaultManager URLsForDirectory:NSCachesDirectory inDomains:NSUserDomainMask].firstObject;
    NSURL *dir = [caches URLByAppendingPathComponent:@"YonderPhotoUploads" isDirectory:YES];
    [NSFileManager.defaultManager createDirectoryAtURL:dir withIntermediateDirectories:YES
                                            attributes:@{NSFileProtectionKey: NSFileProtectionCompleteUntilFirstUserAuthentication}
                                                 error:nullptr];
    [dir setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nullptr];
    return dir;
}

static NSData *encodeCompressedJPEG(UIImage *image) {
    image = YonderUprightPhoto(image);
    CGImageRef cgImage = image.CGImage;
    if (cgImage == nullptr) return nil;
    NSArray<NSNumber *> *qualities = @[@0.78, @0.68, @0.56, @0.44, @0.34];
    for (NSNumber *q in qualities) {
        NSMutableData *out = [NSMutableData data];
        CGImageDestinationRef dest = CGImageDestinationCreateWithData(
            (__bridge CFMutableDataRef)out,
            (__bridge CFStringRef)UTTypeJPEG.identifier,
            1,
            nullptr
        );
        if (dest == nullptr) return nil;
        CGImageDestinationAddImage(dest, cgImage, (__bridge CFDictionaryRef)@{
            (__bridge NSString *)kCGImageDestinationLossyCompressionQuality: q,
        });
        BOOL ok = CGImageDestinationFinalize(dest);
        CFRelease(dest);
        if (ok && out.length > 0 && out.length <= kPhotoCopyMaxBytes) {
            return out;
        }
    }
    return nil;
}

static UIImage *fetchLocalImage(PHAsset *asset) {
    PHImageRequestOptions *options = [PHImageRequestOptions new];
    options.synchronous = YES;
    options.deliveryMode = PHImageRequestOptionsDeliveryModeHighQualityFormat;
    options.resizeMode = PHImageRequestOptionsResizeModeFast;
    options.networkAccessAllowed = NO;
    options.version = PHImageRequestOptionsVersionCurrent;
    __block UIImage *image = nil;
    [[PHImageManager defaultManager] requestImageForAsset:asset
                                               targetSize:CGSizeMake(kPhotoCopyMaxEdge, kPhotoCopyMaxEdge)
                                              contentMode:PHImageContentModeAspectFit
                                                  options:options
                                            resultHandler:^(UIImage *result, NSDictionary *) {
        if (result != nil) image = result;
    }];
    return image;
}

@interface YonderPhotoCopySessionDelegate : NSObject <NSURLSessionTaskDelegate>
+ (instancetype)shared;
- (NSURLSession *)backgroundSession;
- (void)incrementCounter:(NSString *)key;
- (void)recordTempFile:(NSURL *)url forTaskId:(NSUInteger)taskId;
@end

@implementation YonderPhotoCopySessionDelegate {
    NSURLSession *_session;
    NSMutableDictionary<NSNumber *, NSURL *> *_tempFiles;
    NSLock *_lock;
}

+ (instancetype)shared {
    static YonderPhotoCopySessionDelegate *instance;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        instance = [YonderPhotoCopySessionDelegate new];
    });
    return instance;
}

- (instancetype)init {
    if ((self = [super init])) {
        _tempFiles = [NSMutableDictionary dictionary];
        _lock = [NSLock new];
        NSURLSessionConfiguration *config = [NSURLSessionConfiguration backgroundSessionConfigurationWithIdentifier:kPhotoCopySessionId];
        config.discretionary = NO;
        config.sessionSendsLaunchEvents = YES;
        config.waitsForConnectivity = YES;
        config.networkServiceType = NSURLNetworkServiceTypeBackground;
        _session = [NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:nil];
    }
    return self;
}

- (NSURLSession *)backgroundSession {
    return _session;
}

- (void)recordTempFile:(NSURL *)url forTaskId:(NSUInteger)taskId {
    [_lock lock];
    _tempFiles[@(taskId)] = url;
    [_lock unlock];
}

- (void)incrementCounter:(NSString *)key {
    [_lock lock];
    NSDictionary *stored = [NSUserDefaults.standardUserDefaults dictionaryForKey:kPhotoCopyStatusKey] ?: @{};
    NSInteger next = [stored[key] integerValue] + 1;
    updateStatus(@{key: @(next)});
    [_lock unlock];
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
    [_lock lock];
    NSURL *file = _tempFiles[@(task.taskIdentifier)];
    [_tempFiles removeObjectForKey:@(task.taskIdentifier)];
    [_lock unlock];
    if (file != nil) {
        [NSFileManager.defaultManager removeItemAtURL:file error:nullptr];
    }
    NSHTTPURLResponse *http = [task.response isKindOfClass:NSHTTPURLResponse.class] ? (NSHTTPURLResponse *)task.response : nil;
    if (error == nil && http != nil && http.statusCode >= 200 && http.statusCode < 300) {
        [self incrementCounter:@"uploaded"];
    } else {
        [self incrementCounter:@"failed"];
    }
}

@end

static dispatch_queue_t photoCopyQueue(void) {
    static dispatch_queue_t queue;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        queue = dispatch_queue_create("net.yonderbot.photo-copy",
                                      dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL, QOS_CLASS_UTILITY, 0));
    });
    return queue;
}

static NSDictionary *postEvaluateSync(NSString *urlStr, NSString *token, NSArray<NSDictionary *> *candidates) {
    NSURL *url = [NSURL URLWithString:urlStr];
    if (url == nil) return nil;
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url];
    req.HTTPMethod = @"POST";
    req.timeoutInterval = 30;
    [req setValue:[NSString stringWithFormat:@"Bearer %@", token] forHTTPHeaderField:@"Authorization"];
    [req setValue:@"application/json; charset=utf-8" forHTTPHeaderField:@"Content-Type"];
    req.HTTPBody = [NSJSONSerialization dataWithJSONObject:@{@"candidates": candidates} options:0 error:nullptr];
    if (req.HTTPBody == nil) return nil;

    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    __block NSDictionary *responseJSON = nil;
    NSURLSessionDataTask *task = [NSURLSession.sharedSession dataTaskWithRequest:req
                                                               completionHandler:^(NSData *data, NSURLResponse *resp, NSError *err) {
        NSHTTPURLResponse *http = [resp isKindOfClass:NSHTTPURLResponse.class] ? (NSHTTPURLResponse *)resp : nil;
        if (err == nil && http != nil && http.statusCode >= 200 && http.statusCode < 300 && data != nil) {
            id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr];
            if ([parsed isKindOfClass:NSDictionary.class]) responseJSON = parsed;
        }
        dispatch_semaphore_signal(sem);
    }];
    [task resume];
    dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 35 * NSEC_PER_SEC));
    return responseJSON;
}

static void enqueueBackgroundUpload(NSString *uploadURLStr, NSString *token, NSString *assetId, NSData *jpegData, NSDictionary *metadata) {
    NSData *metaData = [NSJSONSerialization dataWithJSONObject:metadata options:0 error:nullptr];
    NSURL *url = [NSURL URLWithString:uploadURLStr];
    if (url == nil || metaData == nil || jpegData.length == 0) return;

    NSString *boundary = [NSString stringWithFormat:@"----YonderPhotoCopy%@", NSUUID.UUID.UUIDString];
    NSMutableData *body = [NSMutableData dataWithCapacity:jpegData.length + metaData.length + 512];
    auto appendStr = ^(NSString *s) {
        [body appendData:[s dataUsingEncoding:NSUTF8StringEncoding]];
    };
    appendStr([NSString stringWithFormat:@"--%@\r\n", boundary]);
    appendStr(@"Content-Disposition: form-data; name=\"metadata\"\r\n");
    appendStr(@"Content-Type: application/json; charset=utf-8\r\n\r\n");
    [body appendData:metaData];
    appendStr([NSString stringWithFormat:@"\r\n--%@\r\n", boundary]);
    appendStr([NSString stringWithFormat:@"Content-Disposition: form-data; name=\"file\"; filename=\"photo-%@.jpg\"\r\n",
               [assetId stringByReplacingOccurrencesOfString:@"/" withString:@"_"]]);
    appendStr(@"Content-Type: image/jpeg\r\n\r\n");
    [body appendData:jpegData];
    appendStr([NSString stringWithFormat:@"\r\n--%@--\r\n", boundary]);

    NSURL *tempFile = [uploadCacheDir() URLByAppendingPathComponent:[NSString stringWithFormat:@"%@.multipart", NSUUID.UUID.UUIDString]];
    if (![body writeToURL:tempFile options:NSDataWritingAtomic error:nullptr]) return;

    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url];
    req.HTTPMethod = @"POST";
    [req setValue:[NSString stringWithFormat:@"Bearer %@", token] forHTTPHeaderField:@"Authorization"];
    [req setValue:[NSString stringWithFormat:@"multipart/form-data; boundary=%@", boundary] forHTTPHeaderField:@"Content-Type"];

    YonderPhotoCopySessionDelegate *delegate = [YonderPhotoCopySessionDelegate shared];
    NSURLSessionUploadTask *task = [[delegate backgroundSession] uploadTaskWithRequest:req fromFile:tempFile];
    [delegate recordTempFile:tempFile forTaskId:task.taskIdentifier];
    [task resume];
}

static void scheduleNextBGTasks(void) {
    if (@available(iOS 13.0, *)) {
        BGProcessingTaskRequest *processing = [[BGProcessingTaskRequest alloc] initWithIdentifier:kPhotoCopyBGProcessingId];
        processing.requiresNetworkConnectivity = YES;
        processing.requiresExternalPower = YES;
        processing.earliestBeginDate = [NSDate dateWithTimeIntervalSinceNow:3600];
        [BGTaskScheduler.sharedScheduler submitTaskRequest:processing error:nullptr];

        BGAppRefreshTaskRequest *refresh = [[BGAppRefreshTaskRequest alloc] initWithIdentifier:kPhotoCopyBGRefreshId];
        refresh.earliestBeginDate = [NSDate dateWithTimeIntervalSinceNow:1800];
        [BGTaskScheduler.sharedScheduler submitTaskRequest:refresh error:nullptr];
    }
}

// Library access cannot authorize a background copy. Block legacy scheduled
// tasks as well as new configuration until a separate grant exists.
static bool hasCopyConsent(void) { return false; }

static void runPhotoCopyScan(void (^completion)(BOOL)) {
    if (!hasCopyConsent()) {
        if (completion) completion(YES);
        return;
    }
    dispatch_async(photoCopyQueue(), ^{
        @autoreleasepool {
            NSDictionary *config = [NSUserDefaults.standardUserDefaults dictionaryForKey:kPhotoCopyDefaultsKey];
            NSString *apiBase = config[@"apiBase"];
            NSString *connectionId = config[@"connectionId"];
            NSString *token = loadTokenFromKeychain();
            if (apiBase.length == 0 || connectionId.length == 0 || token.length == 0) {
                if (completion) completion(YES);
                return;
            }
            PHAuthorizationStatus status = [PHPhotoLibrary authorizationStatusForAccessLevel:PHAccessLevelReadWrite];
            if (status != PHAuthorizationStatusAuthorized && status != PHAuthorizationStatusLimited) {
                updateStatus(@{@"state": @"permission_denied", @"lastError": @"permission_denied"});
                if (completion) completion(YES);
                return;
            }
            updateStatus(@{@"state": @"running", @"lastError": @"", @"queued": @0});

            NSDate *cutoff = [NSDate dateWithTimeIntervalSinceNow:-kPhotoCopyWindowSec];
            PHFetchOptions *options = [PHFetchOptions new];
            options.predicate = [NSPredicate predicateWithFormat:@"creationDate >= %@", cutoff];
            options.sortDescriptors = @[[NSSortDescriptor sortDescriptorWithKey:@"creationDate" ascending:NO]];
            options.fetchLimit = kPhotoCopyMaxScan;
            PHFetchResult<PHAsset *> *assets = [PHAsset fetchAssetsWithMediaType:PHAssetMediaTypeImage options:options];

            NSISO8601DateFormatter *iso = [NSISO8601DateFormatter new];
            NSMutableArray<NSDictionary *> *candidates = [NSMutableArray array];
            NSMutableDictionary<NSString *, PHAsset *> *assetsById = [NSMutableDictionary dictionary];
            NSMutableDictionary<NSString *, NSDictionary *> *metaById = [NSMutableDictionary dictionary];
            YonderPhotoAnchor anchor = {};

            for (NSUInteger i = 0; i < assets.count; i++) {
                PHAsset *asset = assets[i];
                if (asset.isHidden || asset.creationDate == nil) continue;
                NSMutableDictionary *desc = [NSMutableDictionary dictionary];
                YonderDescribePhoto(desc, asset, anchor);
                NSArray<NSString *> *traits = desc[@"traits"] ?: @[];
                if ([traits containsObject:@"screenshot"]) continue;

                NSMutableDictionary *candidate = [@{
                    @"id": asset.localIdentifier,
                    @"capturedAt": [iso stringFromDate:asset.creationDate],
                    @"mediaType": @"photo",
                    @"traits": traits,
                    @"favorite": @(asset.favorite),
                    @"hasLocation": @(asset.location != nil),
                } mutableCopy];
                if (asset.location != nil && asset.location.horizontalAccuracy >= 0) {
                    candidate[@"location"] = @{
                        @"latitude": @(asset.location.coordinate.latitude),
                        @"longitude": @(asset.location.coordinate.longitude),
                    };
                }
                [candidates addObject:candidate];
                assetsById[asset.localIdentifier] = asset;
                metaById[asset.localIdentifier] = candidate;
            }

            if (@available(iOS 15.0, *)) {
                if (assetsById.count > 0) {
                    NSDictionary<NSString *, PHCloudIdentifierMapping *> *mappings =
                        [PHPhotoLibrary.sharedPhotoLibrary cloudIdentifierMappingsForLocalIdentifiers:assetsById.allKeys];
                    for (NSMutableDictionary *candidate in candidates) {
                        PHCloudIdentifier *cloud = mappings[candidate[@"id"]].cloudIdentifier;
                        NSString *key = nil;
                        if (@available(iOS 18.2, *)) {
                            key = [cloud respondsToSelector:NSSelectorFromString(@"archivalStringValue")]
                                ? [cloud valueForKey:@"archivalStringValue"]
                                : nil;
                        } else {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
                            key = cloud.stringValue;
#pragma clang diagnostic pop
                        }
                        if (key.length > 0 && key.length <= 512) {
                            candidate[@"sourceIdentity"] = key;
                            metaById[candidate[@"id"]] = candidate;
                        }
                    }
                }
            }

            NSString *evaluateURL = [NSString stringWithFormat:@"%@/v1/connectors/%@/photo-copies/evaluate", apiBase, connectionId];
            NSString *uploadURL = [NSString stringWithFormat:@"%@/v1/connectors/%@/photo-copies", apiBase, connectionId];
            NSUInteger queued = 0;
            NSUInteger skipped = 0;
            NSUInteger failed = 0;

            for (NSUInteger offset = 0; offset < candidates.count; offset += kPhotoCopyBatchSize) {
                NSRange range = NSMakeRange(offset, MIN(kPhotoCopyBatchSize, candidates.count - offset));
                NSArray<NSDictionary *> *batch = [candidates subarrayWithRange:range];
                NSDictionary *evaluated = postEvaluateSync(evaluateURL, token, batch);
                if (evaluated == nil) {
                    failed += batch.count;
                    continue;
                }
                skipped += [evaluated[@"skipped"] isKindOfClass:NSArray.class] ? [evaluated[@"skipped"] count] : 0;
                NSArray *uploads = [evaluated[@"upload"] isKindOfClass:NSArray.class] ? evaluated[@"upload"] : @[];
                for (NSDictionary *entry in uploads) {
                    NSString *itemId = entry[@"id"];
                    PHAsset *asset = assetsById[itemId];
                    NSDictionary *meta = metaById[itemId];
                    if (asset == nil || meta == nil) continue;
                    UIImage *image = fetchLocalImage(asset);
                    NSData *jpeg = image != nil ? encodeCompressedJPEG(image) : nil;
                    if (jpeg == nil) {
                        failed += 1;
                        continue;
                    }
                    enqueueBackgroundUpload(uploadURL, token, itemId, jpeg, meta);
                    queued += 1;
                }
            }

            int64_t nowMs = (int64_t)(NSDate.date.timeIntervalSince1970 * 1000.0);
            updateStatus(@{
                @"state": queued > 0 ? @"uploading" : @"idle",
                @"scanned": @(candidates.count),
                @"skipped": @(skipped),
                @"queued": @(queued),
                @"failed": @(failed),
                @"lastSyncAtMs": @(nowMs),
                @"lastError": @"",
            });
            scheduleNextBGTasks();
            if (completion) completion(YES);
        }
    });
}

extern "C" void yonder_ios_photo_copy_clear(void);

extern "C" void yonder_ios_photo_copy_register_bg_tasks(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        if (@available(iOS 13.0, *)) {
            [BGTaskScheduler.sharedScheduler registerForTaskWithIdentifier:kPhotoCopyBGProcessingId
                                                                usingQueue:nil
                                                             launchHandler:^(BGTask *task) {
                __weak BGTask *weakTask = task;
                task.expirationHandler = ^{
                    [weakTask setTaskCompletedWithSuccess:NO];
                };
                runPhotoCopyScan(^(BOOL success) {
                    [weakTask setTaskCompletedWithSuccess:success];
                });
            }];
            [BGTaskScheduler.sharedScheduler registerForTaskWithIdentifier:kPhotoCopyBGRefreshId
                                                                usingQueue:nil
                                                             launchHandler:^(BGTask *task) {
                __weak BGTask *weakTask = task;
                task.expirationHandler = ^{
                    [weakTask setTaskCompletedWithSuccess:NO];
                };
                runPhotoCopyScan(^(BOOL success) {
                    [weakTask setTaskCompletedWithSuccess:success];
                });
            }];
        }
    });
    if (!hasCopyConsent()) yonder_ios_photo_copy_clear();
}

extern "C" bool yonder_ios_photo_copy_configure(const char *configJSON, bool startNow) {
    if (!hasCopyConsent() || configJSON == nullptr) return false;
    NSData *data = [NSData dataWithBytes:configJSON length:strlen(configJSON)];
    NSDictionary *parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr];
    if (![parsed isKindOfClass:NSDictionary.class]) return false;
    NSString *apiBase = [parsed[@"apiBase"] isKindOfClass:NSString.class]
        ? [parsed[@"apiBase"] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]
        : nil;
    NSString *token = [parsed[@"token"] isKindOfClass:NSString.class]
        ? [parsed[@"token"] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]
        : nil;
    NSString *connectionId = [parsed[@"connectionId"] isKindOfClass:NSString.class]
        ? [parsed[@"connectionId"] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]
        : nil;
    NSString *deviceId = [parsed[@"deviceId"] isKindOfClass:NSString.class]
        ? [parsed[@"deviceId"] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]
        : nil;
    if (apiBase.length == 0 || token.length == 0 || connectionId.length == 0 || deviceId.length == 0) return false;
    if (![apiBase hasPrefix:@"https://"] && ![apiBase hasPrefix:@"http://"]) return false;
    if ([apiBase hasSuffix:@"/"]) apiBase = [apiBase substringToIndex:apiBase.length - 1];
    if (!saveTokenToKeychain(token)) return false;

    [NSUserDefaults.standardUserDefaults setObject:@{
        @"apiBase": apiBase,
        @"connectionId": connectionId,
        @"deviceId": deviceId,
    } forKey:kPhotoCopyDefaultsKey];
    updateStatus(@{@"state": @"configured", @"lastError": @""});
    scheduleNextBGTasks();
    if (startNow) runPhotoCopyScan(nullptr);
    return true;
}

extern "C" void yonder_ios_photo_copy_sync_now(void) {
    runPhotoCopyScan(nullptr);
}

extern "C" void yonder_ios_photo_copy_status(void *context, YonderAppleReply reply) {
    YonderReplyJSON(context, reply, currentStatusSnapshot());
}

extern "C" void yonder_ios_photo_copy_clear(void) {
    saveTokenToKeychain(nil);
    [NSUserDefaults.standardUserDefaults removeObjectForKey:kPhotoCopyDefaultsKey];
    [NSUserDefaults.standardUserDefaults removeObjectForKey:kPhotoCopyStatusKey];
    if (@available(iOS 13.0, *)) {
        [BGTaskScheduler.sharedScheduler cancelTaskRequestWithIdentifier:kPhotoCopyBGProcessingId];
        [BGTaskScheduler.sharedScheduler cancelTaskRequestWithIdentifier:kPhotoCopyBGRefreshId];
    }
    [[YonderPhotoCopySessionDelegate shared].backgroundSession getAllTasksWithCompletionHandler:^(NSArray<NSURLSessionTask *> *tasks) {
        for (NSURLSessionTask *task in tasks) [task cancel];
    }];
}
