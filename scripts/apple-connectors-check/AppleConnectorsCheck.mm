#import <Contacts/Contacts.h>
#import <UIKit/UIKit.h>
#import <Photos/Photos.h>
#import "../../apps/desktop/apple/AppleResourceBridge.h"

extern "C" int32_t yonder_apple_contacts_status();
extern "C" void yonder_apple_photos_execute(bool, const char *, void *, YonderAppleReply);
extern "C" void yonder_apple_photos_image(const char *, void *, YonderAppleReply);

static void capturePhoto(void *context, int32_t status, const void *bytes, size_t size) {
    NSMutableDictionary *result = (__bridge NSMutableDictionary *)context;
    result[@"status"] = @(status);
    if (status != AppleOK || size < sizeof(uint32_t)) return;
    uint32_t encoded;
    memcpy(&encoded, bytes, sizeof(encoded));
    NSUInteger length = CFSwapInt32BigToHost(encoded);
    if (length > size - sizeof(encoded)) return;
    const uint8_t *frame = (const uint8_t *)bytes;
    NSDictionary *metadata = [NSJSONSerialization JSONObjectWithData:
        [NSData dataWithBytes:frame + sizeof(encoded) length:length] options:0 error:nil];
    NSData *jpeg = [NSData dataWithBytes:frame + sizeof(encoded) + length length:size - sizeof(encoded) - length];
    UIImage *image = [UIImage imageWithData:jpeg];
    NSString *path = [NSHomeDirectory() stringByAppendingPathComponent:@"Documents/vision-fixture.jpg"];
    result[@"saved"] = @([jpeg writeToFile:path atomically:YES]);
    result[@"mimeType"] = metadata[@"mimeType"];
    result[@"decodedWidth"] = @(image.size.width);
    result[@"decodedHeight"] = @(image.size.height);
}
extern "C" void yonder_apple_contacts_execute(bool, const char *, void *, YonderAppleReply);

struct PhotoResult {
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    NSMutableDictionary *result = [NSMutableDictionary dictionary];
};

static void capture(void *context, int32_t status, const void *bytes, size_t size) {
    NSMutableDictionary *result = (__bridge NSMutableDictionary *)context;
    result[@"status"] = @(status);
    if (status == AppleOK) {
        result[@"value"] = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:bytes length:size]
                                                           options:0 error:nil];
    }
}

static void testPhotos(NSMutableDictionary *output) {
    UIGraphicsImageRendererFormat *format = [UIGraphicsImageRendererFormat defaultFormat];
    format.scale = 1;
    UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:CGSizeMake(800, 440) format:format];
    UIImage *fixture = [renderer imageWithActions:^(UIGraphicsImageRendererContext *context) {
        [UIColor.whiteColor setFill];
        [context fillRect:CGRectMake(0, 0, 800, 440)];
        UIBezierPath *triangle = [UIBezierPath bezierPath];
        [triangle moveToPoint:CGPointMake(690, 255)];
        [triangle addLineToPoint:CGPointMake(620, 390)];
        [triangle addLineToPoint:CGPointMake(760, 390)];
        [triangle closePath];
        [[UIColor colorWithRed:0.58 green:0.16 blue:0.76 alpha:1] setFill];
        [triangle fill];
        [@"YONDER ORCHARD 714" drawAtPoint:CGPointMake(55, 110) withAttributes:@{
            NSFontAttributeName: [UIFont boldSystemFontOfSize:56], NSForegroundColorAttributeName: UIColor.blackColor}];
    }];
    __block NSString *identifier;
    NSError *error;
    if (![PHPhotoLibrary.sharedPhotoLibrary performChangesAndWait:^{
        PHAssetChangeRequest *create = [PHAssetChangeRequest creationRequestForAssetFromImage:fixture];
        identifier = create.placeholderForCreatedAsset.localIdentifier;
    } error:&error] || !identifier) { output[@"photoFixtureError"] = @(error.code); return; }
    NSData *json = [NSJSONSerialization dataWithJSONObject:@{@"id": identifier, @"edge": @512} options:0 error:nil];
    NSString *args = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    PhotoResult ocr;
    yonder_apple_photos_execute(true, args.UTF8String, &ocr, [](void *p, int32_t status, const void *bytes, size_t size) {
        PhotoResult *state = static_cast<PhotoResult *>(p);
        capture((__bridge void *)state->result, status, bytes, size);
        dispatch_semaphore_signal(state->done);
    });
    dispatch_semaphore_wait(ocr.done, DISPATCH_TIME_FOREVER);
    output[@"ocr"] = ocr.result;
    PhotoResult image;
    yonder_apple_photos_image(args.UTF8String, &image, [](void *p, int32_t status, const void *bytes, size_t size) {
        PhotoResult *state = static_cast<PhotoResult *>(p);
        capturePhoto((__bridge void *)state->result, status, bytes, size);
        dispatch_semaphore_signal(state->done);
    });
    dispatch_semaphore_wait(image.done, DISPATCH_TIME_FOREVER);
    output[@"photo"] = image.result;
}

#ifdef YONDER_APPLE_ACTION_UI_FIXTURE
extern NSDictionary *YonderRunActionFixture();
static void writeOutput(NSDictionary *);
#endif

@interface FixtureSceneDelegate : UIResponder<UIWindowSceneDelegate>
@property(nonatomic, strong) UIWindow *window;
@end

@implementation FixtureSceneDelegate
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
    self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
    self.window.rootViewController = [UIViewController new];
    [self.window makeKeyAndVisible];
}
#ifdef YONDER_APPLE_ACTION_UI_FIXTURE
- (void)sceneDidBecomeActive:(UIScene *)scene {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
            writeOutput(YonderRunActionFixture());
        });
    });
}
#endif
@end

@interface FixtureDelegate : UIResponder<UIApplicationDelegate>
@end

#ifdef YONDER_APPLE_MUSIC_FIXTURE
extern "C" int32_t yonder_apple_music_status(bool, bool);
extern "C" void yonder_apple_music_read(void *, YonderAppleReply);
#endif

static void writeOutput(NSDictionary *output) {
    NSString *path = [NSHomeDirectory() stringByAppendingPathComponent:@"Documents/acceptance.json"];
    [[NSJSONSerialization dataWithJSONObject:output options:0 error:nil] writeToFile:path atomically:YES];
}

#ifdef YONDER_APPLE_ACTION_FIXTURE
extern NSDictionary *YonderRunActionFixture();
#endif

@implementation FixtureDelegate
- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
#ifdef YONDER_APPLE_MUSIC_FIXTURE
    NSMutableDictionary *output = [@{@"permission": @(yonder_apple_music_status(false, false))} mutableCopy];
    yonder_apple_music_read((__bridge_retained void *)output, [](void *context, int32_t status, const void *, size_t) {
        NSMutableDictionary *result = (__bridge_transfer NSMutableDictionary *)context;
        result[@"read"] = @(status);
        writeOutput(result);
    });
    return YES;
#elif defined(YONDER_APPLE_ACTION_UI_FIXTURE)
    return YES;
#elif defined(YONDER_APPLE_ACTION_FIXTURE)
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSDictionary *output = YonderRunActionFixture();
        writeOutput(output);
    });
    return YES;
#else
    NSMutableDictionary *output = [NSMutableDictionary dictionary];
    output[@"permission"] = @(yonder_apple_contacts_status());
    if (yonder_apple_contacts_status() == AppleGranted) {
        CNMutableContact *contact = [CNMutableContact new];
        NSString *token = [NSUUID.UUID.UUIDString substringToIndex:8];
        contact.givenName = [@"YonderFixture" stringByAppendingString:token];
        contact.familyName = @"Orchard";
        contact.organizationName = @"Test Orchard";
        contact.phoneNumbers = @[[CNLabeledValue labeledValueWithLabel:CNLabelWork
            value:[CNPhoneNumber phoneNumberWithStringValue:@"+15550101010"]]];
        contact.emailAddresses = @[[CNLabeledValue labeledValueWithLabel:CNLabelWork value:@"orchard@example.test"]];
        CNSaveRequest *request = [CNSaveRequest new];
        [request addContact:contact toContainerWithIdentifier:nil];
        NSError *error;
        if ([[CNContactStore new] executeSaveRequest:request error:&error]) {
            NSMutableDictionary *page = [NSMutableDictionary dictionary];
            NSString *query = [NSString stringWithFormat:@"{\"query\":\"%@\",\"limit\":1}", contact.givenName];
            yonder_apple_contacts_execute(false, query.UTF8String, (__bridge void *)page, capture);
            output[@"page"] = page;
            NSString *identifier = [page[@"value"][@"contacts"] firstObject][@"id"];
            if (identifier) {
                NSMutableDictionary *detail = [NSMutableDictionary dictionary];
                NSData *json = [NSJSONSerialization dataWithJSONObject:@{@"id": identifier} options:0 error:nil];
                NSString *arguments = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
                yonder_apple_contacts_execute(true, arguments.UTF8String, (__bridge void *)detail, capture);
                output[@"detail"] = detail;
            }
            CNSaveRequest *cleanup = [CNSaveRequest new];
            [cleanup deleteContact:contact];
            output[@"cleanedUp"] = @([[CNContactStore new] executeSaveRequest:cleanup error:nil]);
        } else output[@"fixtureError"] = @(error.code);
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        testPhotos(output);
        writeOutput(output);
    });
    return YES;
#endif
}
@end

int main(int argc, char *argv[]) {
    @autoreleasepool { return UIApplicationMain(argc, argv, nil, NSStringFromClass(FixtureDelegate.class)); }
}
