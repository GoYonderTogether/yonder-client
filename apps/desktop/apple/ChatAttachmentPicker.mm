#import <AVFoundation/AVFoundation.h>
#import <Photos/Photos.h>
#import <PhotosUI/PhotosUI.h>
#import <UIKit/UIKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#import "ChatPhotoFit.h"

using PickCallback = void (*)(void *, const char *);
using DataCallback = void (*)(void *, const void *, size_t);
typedef void (^PickCompletion)(NSDictionary *);
static char pickerKey;
static char photoObserverKey;
static const NSUInteger maxFileBytes = 50 * 1024 * 1024;
static const NSUInteger maxFitSourceBytes = 64 * 1024 * 1024;
// The Tauri Channel evaluates JavaScript using the WebView. Leave with_webview's dispatcher
// before sending any events, including the immediate import and cancellation notifications.
static void replyPick(void *context, PickCallback callback, NSDictionary *result) {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSData *data = result ? [NSJSONSerialization dataWithJSONObject:result options:0 error:nil] : nil;
        NSString *json = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
        callback(context, json.UTF8String);
    });
}

static BOOL hasPhotoAccess() {
    PHAuthorizationStatus status = [PHPhotoLibrary authorizationStatusForAccessLevel:PHAccessLevelReadWrite];
    return status == PHAuthorizationStatusAuthorized || status == PHAuthorizationStatusLimited;
}

static PHAsset *accessibleAsset(NSString *identifier) {
    if (!hasPhotoAccess() || !identifier.length) return nil;
    PHAsset *asset = [PHAsset fetchAssetsWithLocalIdentifiers:@[identifier] options:nil].firstObject;
    if (!asset || asset.hidden) return nil;
    return (asset.mediaType == PHAssetMediaTypeImage || asset.mediaType == PHAssetMediaTypeVideo) ? asset : nil;
}

static PHAsset *accessiblePhoto(NSString *identifier) {
    return accessibleAsset(identifier);
}

static void replyData(void *context, DataCallback reply, NSData *data) {
    static const uint8_t empty = 0;
    reply(context, data ? (data.length ? data.bytes : &empty) : nullptr, data.length);
}

@interface YonderChatPhotoObserver : NSObject <PHPhotoLibraryChangeObserver>
@property(nonatomic, weak) WKWebView *webView;
@end

@implementation YonderChatPhotoObserver
- (void)photoLibraryDidChange:(PHChange *)change {
    (void)change;
    dispatch_async(dispatch_get_main_queue(), ^{
        [self.webView evaluateJavaScript:@"window.dispatchEvent(new Event('yonder-ios-photo-library-change'))"
            completionHandler:nil];
    });
}

- (void)dealloc {
    [PHPhotoLibrary.sharedPhotoLibrary unregisterChangeObserver:self];
}
@end

extern "C" void yonder_ios_observe_chat_photos(void *webview) {
    WKWebView *view = (__bridge WKWebView *)webview;
    if (!hasPhotoAccess() || objc_getAssociatedObject(view, &photoObserverKey)) return;
    YonderChatPhotoObserver *observer = [YonderChatPhotoObserver new];
    observer.webView = view;
    [PHPhotoLibrary.sharedPhotoLibrary registerChangeObserver:observer];
    objc_setAssociatedObject(view, &photoObserverKey, observer, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

static PHFetchOptions *mediaOptions() {
    PHFetchOptions *options = [PHFetchOptions new];
    options.predicate = [NSPredicate predicateWithFormat:@"mediaType == %d OR mediaType == %d",
                         PHAssetMediaTypeImage, PHAssetMediaTypeVideo];
    options.sortDescriptors = @[[NSSortDescriptor sortDescriptorWithKey:@"creationDate" ascending:NO]];
    return options;
}

static NSDictionary *albumEntry(PHAssetCollection *album, PHFetchOptions *options, BOOL useNullId) {
    if (!album.localizedTitle.length) return nil;
    PHFetchResult<PHAsset *> *result = [PHAsset fetchAssetsInAssetCollection:album options:options];
    if (!result.count) return nil;
    NSString *coverId = result.firstObject.localIdentifier;
    return @{
        @"id": useNullId ? @"" : album.localIdentifier,
        @"title": album.localizedTitle,
        @"count": @(result.count),
        @"coverId": coverId ?: NSNull.null,
    };
}

extern "C" void yonder_ios_chat_photo_albums(void *context, DataCallback reply) {
    // Limited access grants individual photos, without exposing the user's album names.
    if ([PHPhotoLibrary authorizationStatusForAccessLevel:PHAccessLevelReadWrite] != PHAuthorizationStatusAuthorized) {
        replyData(context, reply, [@"[]" dataUsingEncoding:NSUTF8StringEncoding]);
        return;
    }
    PHFetchOptions *options = mediaOptions();
    NSMutableArray *albums = [NSMutableArray array];
    NSMutableSet<NSString *> *seen = [NSMutableSet set];
    NSArray<NSNumber *> *smartOrder = @[
        @(PHAssetCollectionSubtypeSmartAlbumUserLibrary),
        @(PHAssetCollectionSubtypeSmartAlbumFavorites),
        @(PHAssetCollectionSubtypeSmartAlbumVideos),
        @(PHAssetCollectionSubtypeSmartAlbumSelfPortraits),
        @(PHAssetCollectionSubtypeSmartAlbumLivePhotos),
        @(PHAssetCollectionSubtypeSmartAlbumDepthEffect),
        @(PHAssetCollectionSubtypeSmartAlbumScreenshots),
        @(PHAssetCollectionSubtypeSmartAlbumPanoramas),
    ];
    for (NSNumber *subtype in smartOrder) {
        PHFetchResult<PHAssetCollection *> *collections = [PHAssetCollection fetchAssetCollectionsWithType:
            PHAssetCollectionTypeSmartAlbum subtype:(PHAssetCollectionSubtype)subtype.integerValue options:nil];
        PHAssetCollection *album = collections.firstObject;
        if (!album || [seen containsObject:album.localIdentifier]) continue;
        BOOL isRecents = subtype.integerValue == PHAssetCollectionSubtypeSmartAlbumUserLibrary;
        NSDictionary *entry = albumEntry(album, options, isRecents);
        if (entry) {
            [seen addObject:album.localIdentifier];
            [albums addObject:entry];
        }
    }
    NSMutableArray *userAlbums = [NSMutableArray array];
    PHFetchResult<PHAssetCollection *> *collections = [PHAssetCollection fetchAssetCollectionsWithType:
        PHAssetCollectionTypeAlbum subtype:PHAssetCollectionSubtypeAny options:nil];
    for (PHAssetCollection *album in collections) {
        if ([seen containsObject:album.localIdentifier]) continue;
        NSDictionary *entry = albumEntry(album, options, NO);
        if (entry) {
            [seen addObject:album.localIdentifier];
            [userAlbums addObject:entry];
        }
    }
    [userAlbums sortUsingComparator:^NSComparisonResult(NSDictionary *left, NSDictionary *right) {
        return [left[@"title"] localizedStandardCompare:right[@"title"]];
    }];
    [albums addObjectsFromArray:userAlbums];
    if ([PHPhotoLibrary authorizationStatusForAccessLevel:PHAccessLevelReadWrite] != PHAuthorizationStatusAuthorized) {
        [albums removeAllObjects];
    }
    replyData(context, reply, [NSJSONSerialization dataWithJSONObject:albums options:0 error:nil]);
}

extern "C" void yonder_ios_chat_photo_page(const char *albumId, unsigned int offset, unsigned int limit,
                                           void *context, DataCallback reply) {
    if (!hasPhotoAccess()) {
        replyData(context, reply, nil);
        return;
    }
    PHFetchOptions *options = mediaOptions();
    options.fetchLimit = (NSUInteger)offset + limit + 1;
    PHFetchResult<PHAsset *> *photos;
    if (albumId) {
        if ([PHPhotoLibrary authorizationStatusForAccessLevel:PHAccessLevelReadWrite] != PHAuthorizationStatusAuthorized) {
            replyData(context, reply, nil);
            return;
        }
        NSString *identifier = [NSString stringWithUTF8String:albumId];
        PHAssetCollection *album = [PHAssetCollection fetchAssetCollectionsWithLocalIdentifiers:@[identifier] options:nil].firstObject;
        photos = album ? [PHAsset fetchAssetsInAssetCollection:album options:options] : nil;
    } else {
        photos = [PHAsset fetchAssetsWithOptions:options];
    }
    NSMutableArray *assets = [NSMutableArray arrayWithCapacity:limit];
    NSMutableArray<NSString *> *ids = [NSMutableArray arrayWithCapacity:limit];
    for (NSUInteger index = offset; index < MIN(photos.count, (NSUInteger)offset + limit); ++index) {
        PHAsset *photo = photos[index];
        [ids addObject:photo.localIdentifier];
        BOOL isVideo = photo.mediaType == PHAssetMediaTypeVideo;
        [assets addObject:@{
            @"id": photo.localIdentifier,
            @"createdAt": photo.creationDate ? @(photo.creationDate.timeIntervalSince1970 * 1000) : NSNull.null,
            @"mediaType": isVideo ? @"video" : @"image",
            @"duration": isVideo ? @(photo.duration) : NSNull.null,
        }];
    }
    // A Settings change can narrow the accessible library while a page is being read.
    if (!hasPhotoAccess() ||
        (albumId && [PHPhotoLibrary authorizationStatusForAccessLevel:PHAccessLevelReadWrite] != PHAuthorizationStatusAuthorized) ||
        (ids.count && [PHAsset fetchAssetsWithLocalIdentifiers:ids options:nil].count != ids.count)) {
        replyData(context, reply, nil);
        return;
    }
    NSDictionary *page = @{ @"assets": assets, @"more": @(photos.count > (NSUInteger)offset + limit) };
    replyData(context, reply, [NSJSONSerialization dataWithJSONObject:page options:0 error:nil]);
}

extern "C" void yonder_ios_chat_photo_thumbnail(const char *assetId, bool preview, void *context, DataCallback reply) {
    NSString *identifier = [NSString stringWithUTF8String:assetId];
    PHAsset *asset = accessiblePhoto(identifier);
    if (!asset) {
        replyData(context, reply, NSData.data);
        return;
    }
    PHImageRequestOptions *options = [PHImageRequestOptions new];
    options.deliveryMode = PHImageRequestOptionsDeliveryModeHighQualityFormat;
    options.resizeMode = PHImageRequestOptionsResizeModeExact;
    options.networkAccessAllowed = YES;
    static PHCachingImageManager *manager;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ manager = [PHCachingImageManager new]; });
    CGFloat size = preview ? 1280 : 360;
    [manager requestImageForAsset:asset targetSize:CGSizeMake(size, size)
        contentMode:preview ? PHImageContentModeAspectFit : PHImageContentModeAspectFill options:options
        resultHandler:^(UIImage *image, NSDictionary *info) {
            if ([info[PHImageResultIsDegradedKey] boolValue]) return;
            NSData *jpeg = image && accessiblePhoto(identifier) ? UIImageJPEGRepresentation(image, 0.83) : nil;
            replyData(context, reply, jpeg ?: NSData.data);
        }];
}

extern "C" void yonder_ios_manage_chat_photo_access(void *webview, void *context, DataCallback reply) {
    if ([PHPhotoLibrary authorizationStatusForAccessLevel:PHAccessLevelReadWrite] == PHAuthorizationStatusLimited) {
        WKWebView *view = (__bridge WKWebView *)webview;
        UIViewController *parent = view.window.rootViewController;
        if (!parent || parent.presentedViewController) {
            replyData(context, reply, nil);
            return;
        }
        [PHPhotoLibrary.sharedPhotoLibrary presentLimitedLibraryPickerFromViewController:parent
            completionHandler:^(NSArray<NSString *> *) { replyData(context, reply, NSData.data); }];
    } else {
        NSURL *settings = [NSURL URLWithString:UIApplicationOpenSettingsURLString];
        [UIApplication.sharedApplication openURL:settings options:@{} completionHandler:^(BOOL opened) {
            replyData(context, reply, opened ? NSData.data : nil);
        }];
    }
}

@interface YonderChatAttachmentPicker : NSObject <UIImagePickerControllerDelegate, UINavigationControllerDelegate, UIDocumentPickerDelegate, PHPickerViewControllerDelegate>
@property(nonatomic, weak) WKWebView *webView;
@property(nonatomic, copy) NSString *session;
@property(nonatomic, copy) NSString *directory;
@property(nonatomic) NSUInteger limit;
@property(nonatomic) BOOL allowPhotoFit;
@property(nonatomic, strong) UIViewController *picker;
@property(nonatomic) PHAssetResourceDataRequestID resourceRequest;
@property(nonatomic, strong) NSProgress *selectionProgress;
@property(nonatomic, copy) PickCompletion completion;
@property(nonatomic, strong) NSMutableArray<NSDictionary *> *files;
@property(nonatomic, copy) NSString *issue;
@end

@implementation YonderChatAttachmentPicker
- (void)closePicker {
    [self.picker dismissViewControllerAnimated:YES completion:nil];
    self.picker = nil;
}

- (void)finish:(BOOL)cancelled {
    PickCompletion complete = self.completion;
    if (!complete) return;
    self.completion = nil;
    [self.selectionProgress cancel];
    self.selectionProgress = nil;
    if (self.resourceRequest) {
        [PHAssetResourceManager.defaultManager cancelDataRequest:self.resourceRequest];
        self.resourceRequest = PHInvalidAssetResourceDataRequestID;
    }
    [self closePicker];
    if (objc_getAssociatedObject(self.webView, &pickerKey) == self) {
        objc_setAssociatedObject(self.webView, &pickerKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    complete(cancelled ? @{} : @{ @"files": self.files, @"issue": self.issue ?: NSNull.null });
}

- (NSURL *)outputAt:(NSUInteger)index {
    return [NSURL fileURLWithPath:[self.directory stringByAppendingPathComponent:@(index).stringValue]];
}

- (NSDictionary *)stagedFile:(NSUInteger)index name:(NSString *)name type:(UTType *)type {
    return @{ @"index": @(index), @"name": name.length ? name.lastPathComponent : @"attachment",
              @"mime": type.preferredMIMEType ?: @"application/octet-stream" };
}

// Copies synchronously while the system picker grants access to the selected URL.
- (NSDictionary *)stageURL:(NSURL *)url name:(NSString *)name index:(NSUInteger)index {
    if (!url.isFileURL) return @{ @"issue": @"pickFailed" };
    NSDictionary *values = [url resourceValuesForKeys:@[NSURLIsRegularFileKey, NSURLFileSizeKey, NSURLContentTypeKey]
                                               error:nil];
    NSNumber *size = values[NSURLFileSizeKey];
    if (![values[NSURLIsRegularFileKey] boolValue] || !size) return @{ @"issue": @"pickFailed" };
    if (size.unsignedLongLongValue > maxFileBytes) return @{ @"issue": @"fileTooLarge" };
    if (![NSFileManager.defaultManager copyItemAtURL:url toURL:[self outputAt:index] error:nil]) {
        return @{ @"issue": @"pickFailed" };
    }
    NSString *filename = name.length ? name.lastPathComponent : url.lastPathComponent;
    NSString *extension = url.pathExtension;
    UTType *type = values[NSURLContentTypeKey];
    if (!type.preferredMIMEType && extension.length) type = [UTType typeWithFilenameExtension:extension];
    return [self stagedFile:index name:filename type:type];
}

- (void)record:(NSDictionary *)item {
    NSString *issue = item[@"issue"];
    if (issue) {
        if (!self.issue || [issue isEqualToString:@"fileTooLarge"]) self.issue = issue;
    } else {
        [self.files addObject:item];
    }
}

- (void)importLibraryPhoto:(NSString *)identifier completion:(void (^)(NSDictionary *))done {
    PHAsset *asset = accessibleAsset(identifier);
    PHAssetResource *resource = nil;
    if (asset) {
        BOOL isVideo = asset.mediaType == PHAssetMediaTypeVideo;
        for (PHAssetResource *candidate in [PHAssetResource assetResourcesForAsset:asset]) {
            if (isVideo) {
                if (candidate.type == PHAssetResourceTypeFullSizeVideo) {
                    resource = candidate;
                    break;
                }
                if (candidate.type == PHAssetResourceTypeVideo) resource = candidate;
            } else {
                if (candidate.type == PHAssetResourceTypeFullSizePhoto) {
                    resource = candidate;
                    break;
                }
                if (candidate.type == PHAssetResourceTypePhoto) resource = candidate;
            }
        }
    }
    if (!resource) {
        done(@{ @"issue": @"pickFailed" });
        return;
    }
    NSUInteger index = self.files.count;
    // Only default-send known still album photos get the larger temporary input budget.
    BOOL mayFit = self.allowPhotoFit && asset.mediaType == PHAssetMediaTypeImage &&
        !(asset.mediaSubtypes & PHAssetMediaSubtypePhotoLive) &&
        isResizableStillType(resource.uniformTypeIdentifier);
    NSFileManager *files = NSFileManager.defaultManager;
    NSURL *output = [self outputAt:index];
    NSURL *source = mayFit ? [NSURL fileURLWithPath:
        [self.directory stringByAppendingPathComponent:[NSString stringWithFormat:@".source-%lu", (unsigned long)index]]] : nil;
    NSFileHandle *handle = nil;
    if (source) {
        if ([files createFileAtPath:source.path contents:nil attributes:nil]) {
            handle = [NSFileHandle fileHandleForWritingToURL:source error:nil];
        }
        if (!handle) {
            [files removeItemAtURL:source error:nil];
            done(@{ @"issue": @"pickFailed" });
            return;
        }
    }
    NSMutableData *buffer = [NSMutableData data];
    NSUInteger inputLimit = mayFit ? maxFitSourceBytes : maxFileBytes;
    PHAssetResourceRequestOptions *options = [PHAssetResourceRequestOptions new];
    options.networkAccessAllowed = YES;
    PHAssetResourceManager *manager = PHAssetResourceManager.defaultManager;
    __block PHAssetResourceDataRequestID request = PHInvalidAssetResourceDataRequestID;
    __block NSUInteger received = 0;
    __block NSString *issue = nil;
    PHAssetResourceDataRequestID started = [manager requestDataForAssetResource:resource options:options
        dataReceivedHandler:^(NSData *data) {
            PHAssetResourceDataRequestID cancel = PHInvalidAssetResourceDataRequestID;
            @synchronized (buffer) {
                if (issue) return;
                if (data.length > inputLimit - received) issue = @"fileTooLarge";
                else if (handle && ![handle writeData:data error:nil]) issue = @"pickFailed";
                else {
                    if (!handle) [buffer appendData:data];
                    received += data.length;
                }
                if (issue) cancel = request;
            }
            if (cancel) [manager cancelDataRequest:cancel];
        } completionHandler:^(NSError *error) {
            NSDictionary *item = nil;
            @synchronized (buffer) {
                if (handle && ![handle closeAndReturnError:nil] && !issue) issue = @"pickFailed";
                if (issue) item = @{ @"issue": issue };
            }
            if (!item) {
                NSString *name = resource.originalFilename;
                UTType *type = [UTType typeWithIdentifier:resource.uniformTypeIdentifier];
                if (error || !accessiblePhoto(identifier)) item = @{ @"issue": @"pickFailed" };
                else if (received > maxFileBytes) {
                    if (fitStillPhoto(source, output, maxFileBytes) && accessiblePhoto(identifier)) {
                        name = [name.stringByDeletingPathExtension stringByAppendingPathExtension:@"jpg"];
                        type = UTTypeJPEG;
                    } else item = @{ @"issue": @"fileTooLarge" };
                } else if (source ? ![files moveItemAtURL:source toURL:output error:nil] :
                    ![buffer writeToURL:output options:0 error:nil]) {
                    item = @{ @"issue": @"pickFailed" };
                }
                if (!item) item = [self stagedFile:index name:name type:type];
            }
            if (source) [files removeItemAtURL:source error:nil];
            if (item[@"issue"]) [files removeItemAtURL:output error:nil];
            dispatch_async(dispatch_get_main_queue(), ^{
                self.resourceRequest = PHInvalidAssetResourceDataRequestID;
                if (self.completion) done(item);
            });
        }];
    self.resourceRequest = started;
    @synchronized (buffer) {
        request = started;
        if (!issue) return;
    }
    if (started) [manager cancelDataRequest:started];
}

- (void)importPhotos:(NSArray<NSString *> *)photos at:(NSUInteger)index {
    if (!self.completion) return;
    if (index == photos.count) {
        [self finish:NO];
        return;
    }
    [self importLibraryPhoto:photos[index] completion:^(NSDictionary *item) {
        if (!self.completion) return;
        [self record:item];
        [self importPhotos:photos at:index + 1];
    }];
}

// The system gives this app a temporary URL for each selected item, even without
// Photos access. Stage it before its provider callback returns. Never resolve asset IDs.
- (void)importSelection:(NSArray<PHPickerResult *> *)results at:(NSUInteger)index {
    if (!self.completion) return;
    if (index == results.count) {
        [self finish:NO];
        return;
    }
    NSItemProvider *provider = results[index].itemProvider;
    self.selectionProgress = [provider loadFileRepresentationForTypeIdentifier:UTTypeImage.identifier
        completionHandler:^(NSURL *url, NSError *error) {
            NSDictionary *item = error || !url ? @{ @"issue": @"pickFailed" } :
                [self stageURL:url name:url.lastPathComponent index:index];
            dispatch_async(dispatch_get_main_queue(), ^{
                self.selectionProgress = nil;
                if (!self.completion) return;
                [self record:item];
                [self importSelection:results at:index + 1];
            });
        }];
}

- (void)picker:(PHPickerViewController *)picker didFinishPicking:(NSArray<PHPickerResult *> *)results {
    if (picker != self.picker) return;
    if (!results.count) { [self finish:YES]; return; }
    if (results.count > self.limit) {
        self.issue = @"tooManyFiles";
        [self finish:NO];
        return;
    }
    self.completion(@{ @"importing": @YES });
    [self closePicker];
    [self importSelection:results at:0];
}

- (void)showCamera:(UIViewController *)parent {
    if (![UIImagePickerController isSourceTypeAvailable:UIImagePickerControllerSourceTypeCamera]) {
        self.issue = @"cameraUnavailable";
        [self finish:NO];
        return;
    }
    AVAuthorizationStatus status = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo];
    if (status == AVAuthorizationStatusNotDetermined) {
        [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL granted) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (!self.completion) return;
                if (granted) [self showCamera:parent];
                else {
                    self.issue = @"cameraDenied";
                    [self finish:NO];
                }
            });
        }];
        return;
    }
    if (status != AVAuthorizationStatusAuthorized) {
        self.issue = @"cameraDenied";
        [self finish:NO];
        return;
    }
    UIImagePickerController *camera = [UIImagePickerController new];
    camera.sourceType = UIImagePickerControllerSourceTypeCamera;
    camera.mediaTypes = @[UTTypeImage.identifier];
    camera.delegate = self;
    camera.modalPresentationStyle = UIModalPresentationFullScreen;
    self.picker = camera;
    [parent presentViewController:camera animated:YES completion:nil];
}

- (void)imagePickerControllerDidCancel:(UIImagePickerController *)picker {
    if (picker == self.picker) [self finish:YES];
}

- (void)imagePickerController:(UIImagePickerController *)picker didFinishPickingMediaWithInfo:(NSDictionary<UIImagePickerControllerInfoKey,id> *)info {
    if (picker != self.picker) return;
    self.completion(@{ @"importing": @YES });
    [self closePicker];
    UIImage *image = info[UIImagePickerControllerOriginalImage];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSData *jpeg = image ? UIImageJPEGRepresentation(image, 0.95) : nil;
        NSDictionary *item;
        if (jpeg.length > maxFileBytes) item = @{ @"issue": @"fileTooLarge" };
        else if (![jpeg writeToURL:[self outputAt:0] options:0 error:nil]) item = @{ @"issue": @"pickFailed" };
        else item = [self stagedFile:0 name:@"Photo.jpg" type:UTTypeJPEG];
        dispatch_async(dispatch_get_main_queue(), ^{
            if (!self.completion) return;
            [self record:item];
            [self finish:NO];
        });
    });
}

- (void)documentPicker:(UIDocumentPickerViewController *)picker didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
    if (picker != self.picker) return;
    self.completion(@{ @"importing": @YES });
    [self closePicker];
    NSUInteger limit = self.limit;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSMutableArray<NSDictionary *> *items = [NSMutableArray array];
        NSUInteger index = 0;
        for (NSURL *url in urls) {
            if (index == limit) {
                [items addObject:@{ @"issue": @"tooManyFiles" }];
                break;
            }
            if (![NSFileManager.defaultManager fileExistsAtPath:self.directory]) break;
            BOOL access = [url startAccessingSecurityScopedResource];
            NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
            __block NSDictionary *item;
            [coordinator coordinateReadingItemAtURL:url options:0 error:nil byAccessor:^(NSURL *accessibleURL) {
                item = [self stageURL:accessibleURL name:url.lastPathComponent index:index];
            }];
            if (access) [url stopAccessingSecurityScopedResource];
            [items addObject:item ?: @{ @"issue": @"pickFailed" }];
            if (item && !item[@"issue"]) ++index;
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            if (!self.completion) return;
            for (NSDictionary *item in items) [self record:item];
            [self finish:NO];
        });
    });
}

- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)picker {
    if (picker == self.picker) [self finish:YES];
}
@end

extern "C" void yonder_ios_pick_chat_attachments(void *webview, const char *session, const char *directory,
                                                  bool documents, bool camera, bool allowPhotoFit, const char *photoIdsJSON,
                                                  unsigned int limit, void *context, PickCallback callback) {
    WKWebView *view = (__bridge WKWebView *)webview;
    YonderChatAttachmentPicker *previous = objc_getAssociatedObject(view, &pickerKey);
    [previous finish:YES];
    UIViewController *parent = view.window.rootViewController;
    if (!parent || parent.viewIfLoaded.window == nil || parent.presentedViewController) {
        replyPick(context, callback, nil);
        return;
    }
    NSData *encoded = [NSData dataWithBytes:photoIdsJSON length:strlen(photoIdsJSON)];
    NSArray<NSString *> *photoIds = [NSJSONSerialization JSONObjectWithData:encoded options:0 error:nil];
    YonderChatAttachmentPicker *sessionPicker = [YonderChatAttachmentPicker new];
    sessionPicker.webView = view;
    sessionPicker.session = [NSString stringWithUTF8String:session];
    sessionPicker.directory = [NSString stringWithUTF8String:directory];
    sessionPicker.limit = limit;
    sessionPicker.allowPhotoFit = allowPhotoFit;
    sessionPicker.files = [NSMutableArray array];
    sessionPicker.completion = ^(NSDictionary *result) { replyPick(context, callback, result); };
    objc_setAssociatedObject(view, &pickerKey, sessionPicker, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    if (documents) {
        UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc]
            initForOpeningContentTypes:@[UTTypeItem] asCopy:NO];
        picker.allowsMultipleSelection = limit > 1;
        picker.delegate = sessionPicker;
        sessionPicker.picker = picker;
    } else if (camera) {
        [sessionPicker showCamera:parent];
        return;
    } else if (!photoIds.count) {
        PHPickerConfiguration *config = [PHPickerConfiguration new];
        config.filter = PHPickerFilter.imagesFilter;
        config.selectionLimit = limit;
        config.selection = PHPickerConfigurationSelectionOrdered;
        config.preferredAssetRepresentationMode = PHPickerConfigurationAssetRepresentationModeCurrent;
        PHPickerViewController *picker = [[PHPickerViewController alloc] initWithConfiguration:config];
        picker.delegate = sessionPicker;
        sessionPicker.picker = picker;
    } else {
        sessionPicker.completion(@{ @"importing": @YES });
        [sessionPicker importPhotos:photoIds at:0];
        return;
    }
    sessionPicker.picker.modalPresentationStyle = UIModalPresentationFullScreen;
    [parent presentViewController:sessionPicker.picker animated:YES completion:nil];
}

extern "C" void yonder_ios_close_chat_attachments(void *webview, const char *session) {
    WKWebView *view = (__bridge WKWebView *)webview;
    YonderChatAttachmentPicker *picker = objc_getAssociatedObject(view, &pickerKey);
    if ([picker.session isEqualToString:[NSString stringWithUTF8String:session]]) [picker finish:YES];
}
