#import <TargetConditionals.h>
#import <UserNotifications/UserNotifications.h>

#if TARGET_OS_IOS
#import <UIKit/UIKit.h>
#import <objc/runtime.h>

extern "C" bool yonder_ios_is_place_notification(UNNotificationRequest *request);
extern "C" void yonder_ios_install_notifications();
extern "C" void yonder_ios_set_badge_count(int32_t count);
static void applyBadgeCount(NSInteger count) {
    NSInteger clamped = MAX(0, count);
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    if (@available(iOS 16.0, *)) {
        [center setBadgeCount:clamped withCompletionHandler:^(NSError *error) {}];
    } else {
        UIApplication.sharedApplication.applicationIconBadgeNumber = clamped;
    }
}
extern "C" void yonder_ios_set_badge_count(int32_t count) {
    dispatch_async(dispatch_get_main_queue(), ^{
        applyBadgeCount((NSInteger)count);
    });
}
static NSString *gActiveConversationId = nil;
static NSLock *activeConversationLock() {
    static NSLock *lock = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        lock = [NSLock new];
    });
    return lock;
}
extern "C" void yonder_ios_set_active_conversation(const char *conversationId) {
    NSString *value = nil;
    if (conversationId && conversationId[0] != '\0') {
        value = [NSString stringWithUTF8String:conversationId];
    }
    NSLock *lock = activeConversationLock();
    [lock lock];
    gActiveConversationId = [value copy];
    [lock unlock];
}
static NSString *currentActiveConversation() {
    NSLock *lock = activeConversationLock();
    [lock lock];
    NSString *value = gActiveConversationId;
    [lock unlock];
    return value;
}
static void handleRead(NSDictionary *userInfo, void (^completion)(UIBackgroundFetchResult));
static void didReceiveRead(id self, SEL, UIApplication *application, NSDictionary *userInfo,
                           void (^completion)(UIBackgroundFetchResult));
extern "C" void yonder_ios_notification_open(const char *payload);
extern "C" void yonder_ios_notification_token(const char *token, bool sandbox);

extern "C" void yonder_ios_open_notification_settings(void *context, void (*callback)(void *, bool)) {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSString *url = UIApplicationOpenSettingsURLString;
        if (@available(iOS 15.4, *)) url = UIApplicationOpenNotificationSettingsURLString;
        [UIApplication.sharedApplication openURL:[NSURL URLWithString:url]
                                          options:@{}
                                completionHandler:^(BOOL opened) { callback(context, opened); }];
    });
}

@interface YonderNotificationDelegate : NSObject <UNUserNotificationCenterDelegate>
@end

@implementation YonderNotificationDelegate

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completion {
    if (yonder_ios_is_place_notification(notification.request)) {
        completion(static_cast<UNNotificationPresentationOptions>(
            UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionSound));
        return;
    }
    id rawConversationId = notification.request.content.userInfo[@"conversationId"];
    NSString *active = currentActiveConversation();
    if ([rawConversationId isKindOfClass:NSString.class] &&
        ((NSString *)rawConversationId).length > 0 &&
        active.length > 0 &&
        [(NSString *)rawConversationId isEqualToString:active]) {
        completion(static_cast<UNNotificationPresentationOptions>(0));
        return;
    }
    // Silent native OS banner for foreground messages in other conversations (no sound).
    completion(static_cast<UNNotificationPresentationOptions>(UNNotificationPresentationOptionBanner));
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
 didReceiveNotificationResponse:(UNNotificationResponse *)response
          withCompletionHandler:(void (^)(void))completion {
    // A local place reminder only opens Yonder through the system's default action.
    if (!yonder_ios_is_place_notification(response.notification.request) &&
        [response.actionIdentifier isEqualToString:UNNotificationDefaultActionIdentifier]) {
        NSDictionary *info = response.notification.request.content.userInfo;
        NSArray<NSString *> *keys = @[ @"notificationId", @"conversationId", @"messageId", @"recipientMemberId" ];
        NSMutableDictionary *target = [NSMutableDictionary dictionary];
        for (NSString *key in keys) {
            NSString *part = info[key];
            if (![part isKindOfClass:NSString.class] || part.length == 0) break;
            target[key] = part;
        }
        if (target.count == keys.count) {
            id itemId = info[@"itemId"];
            if ([itemId isKindOfClass:NSString.class]) target[@"itemId"] = itemId;
            NSData *json = [NSJSONSerialization dataWithJSONObject:target options:0 error:nullptr];
            NSString *serialized = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
            if (serialized.UTF8String) yonder_ios_notification_open(serialized.UTF8String);
        }
    }
    completion();
}

@end

static void didRegister(id self, SEL, UIApplication *application, NSData *deviceToken) {
    NSMutableString *hex = [NSMutableString stringWithCapacity:deviceToken.length * 2];
    const uint8_t *bytes = static_cast<const uint8_t *>(deviceToken.bytes);
    for (NSUInteger index = 0; index < deviceToken.length; index++) {
        [hex appendFormat:@"%02x", bytes[index]];
    }
    NSString *environment = [NSBundle.mainBundle objectForInfoDictionaryKey:@"YonderPushEnvironment"];
    yonder_ios_notification_token(hex.UTF8String, [environment isEqualToString:@"sandbox"]);
}

// A delayed read must not remove newer notifications, including messages with the same timestamp.
static BOOL readCoversNotification(NSDictionary *read, NSDictionary *alert) {
    for (NSString *key in @[@"recipientMemberId", @"conversationId"]) {
        NSString *value = read[key];
        if (![value isKindOfClass:NSString.class] || !value.length || ![value isEqual:alert[key]]) return NO;
    }
    NSString *messageId = alert[@"messageId"], *throughId = read[@"throughMessageId"];
    if (![messageId isKindOfClass:NSString.class] || !messageId.length ||
        ![throughId isKindOfClass:NSString.class] || !throughId.length) return NO;
    NSString *at = alert[@"messageAt"], *through = read[@"throughAt"];
    for (NSString *stamp in @[at ?: NSNull.null, through ?: NSNull.null]) {
        if (![stamp isKindOfClass:NSString.class] || !stamp.length || stamp.length > 18 ||
            [stamp rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"0123456789"].invertedSet].location != NSNotFound) return NO;
    }
    return at.longLongValue < through.longLongValue ||
        (at.longLongValue == through.longLongValue && [messageId compare:throughId options:NSLiteralSearch] != NSOrderedDescending);
}

static NSString *const kReadPushType = @"read";
static void handleRead(NSDictionary *userInfo, void (^completion)(UIBackgroundFetchResult)) {
    if (![userInfo[@"type"] isEqual:kReadPushType]) {
        completion(UIBackgroundFetchResultNoData);
        return;
    }
    id badge = userInfo[@"badge"] ?: userInfo[@"aps"][@"badge"];
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    [center getDeliveredNotificationsWithCompletionHandler:^(NSArray<UNNotification *> *delivered) {
        NSMutableArray<NSString *> *identifiers = [NSMutableArray array];
        for (UNNotification *notification in delivered) {
            if (readCoversNotification(userInfo, notification.request.content.userInfo)) {
                [identifiers addObject:notification.request.identifier];
            }
        }
        if (identifiers.count > 0) [center removeDeliveredNotificationsWithIdentifiers:identifiers];
        dispatch_async(dispatch_get_main_queue(), ^{
            if ([badge isKindOfClass:NSNumber.class]) {
                applyBadgeCount([badge integerValue]);
            }
            completion(UIBackgroundFetchResultNewData);
        });
    }];
}

static void didReceiveRead(id self, SEL, UIApplication *application, NSDictionary *userInfo,
                           void (^completion)(UIBackgroundFetchResult)) {
    handleRead(userInfo, completion);
}

static void didFailToRegister(id self, SEL, UIApplication *application, NSError *error) {
    // Registration is retried at next application activation or when the user enables permission.
    NSLog(@"Yonder APNs registration unavailable (%ld)", (long)error.code);
}

extern "C" void yonder_ios_install_notifications() {
    static YonderNotificationDelegate *delegate = [YonderNotificationDelegate new];
    UNUserNotificationCenter.currentNotificationCenter.delegate = delegate;
    // Tao builds its UIApplicationDelegate dynamically before calling UIApplicationMain.
    // Add only the system callbacks that Tao does not implement.
    Class taoDelegate = NSClassFromString(@"AppDelegate");
    if (taoDelegate) {
        // Silent reads and token registration go to UIApplicationDelegate, not the alert delegate.
        class_addMethod(taoDelegate, @selector(application:didReceiveRemoteNotification:fetchCompletionHandler:),
                        reinterpret_cast<IMP>(didReceiveRead), "v@:@@@?");
        class_addMethod(taoDelegate, @selector(application:didRegisterForRemoteNotificationsWithDeviceToken:),
                        reinterpret_cast<IMP>(didRegister), "v@:@@");
        class_addMethod(taoDelegate, @selector(application:didFailToRegisterForRemoteNotificationsWithError:),
                        reinterpret_cast<IMP>(didFailToRegister), "v@:@@");
    }
}
#endif

#if TARGET_OS_OSX

#import <Intents/Intents.h>
#import <Security/SecTask.h>
#import <ImageIO/ImageIO.h>

// A bare development binary has no application identity for UserNotifications.
static bool isNotificationApp() {
    return [NSBundle.mainBundle.bundleURL.pathExtension isEqualToString:@"app"];
}

extern "C" void yonder_macos_notification_open(const char *payload);

API_AVAILABLE(macos(10.14))
@interface YonderMacNotificationDelegate : NSObject <UNUserNotificationCenterDelegate>
@end

@implementation YonderMacNotificationDelegate

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completion {
    // Respect content.sound: foreground other-conversation banners omit sound to stay silent.
    BOOL playSound = notification.request.content.sound != nil;
#if __MAC_OS_X_VERSION_MIN_REQUIRED < 110000
    if (@available(macOS 11.0, *)) {
        UNNotificationPresentationOptions options =
            UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList;
        if (playSound) options |= UNNotificationPresentationOptionSound;
        completion(options);
    } else {
        UNNotificationPresentationOptions options = UNNotificationPresentationOptionAlert;
        if (playSound) options |= UNNotificationPresentationOptionSound;
        completion(options);
    }
#else
    UNNotificationPresentationOptions options =
        UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList;
    if (playSound) options |= UNNotificationPresentationOptionSound;
    completion(options);
#endif
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
 didReceiveNotificationResponse:(UNNotificationResponse *)response
          withCompletionHandler:(void (^)(void))completion {
    id target = response.notification.request.content.userInfo[@"yonderTarget"];
    if ([response.actionIdentifier isEqualToString:UNNotificationDefaultActionIdentifier] &&
        [target isKindOfClass:NSString.class]) {
        dispatch_async(dispatch_get_main_queue(), ^{
            yonder_macos_notification_open([target UTF8String]);
            completion();
        });
    } else {
        completion();
    }
}

@end

extern "C" void yonder_macos_install_notifications() {
    if (@available(macOS 10.14, *)) {
        if (!isNotificationApp()) return;
        static YonderMacNotificationDelegate *delegate = [YonderMacNotificationDelegate new];
        UNUserNotificationCenter.currentNotificationCenter.delegate = delegate;
    }
}

extern "C" void yonder_macos_dismiss_notification(const uint8_t *payload, size_t length) {
    if (@available(macOS 10.14, *)) {
        if (!isNotificationApp() || !length) return;
        NSString *conversation = [[NSString alloc] initWithBytes:payload length:length encoding:NSUTF8StringEncoding];
        if (!conversation) return;
        UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
        [center getDeliveredNotificationsWithCompletionHandler:^(NSArray<UNNotification *> *notices) {
            NSMutableArray *matches = [NSMutableArray array];
            for (UNNotification *notice in notices) {
                if ([notice.request.content.threadIdentifier isEqualToString:conversation])
                    [matches addObject:notice.request.identifier];
            }
            if (matches.count) [center removeDeliveredNotificationsWithIdentifiers:matches];
        }];
    }
}

extern "C" bool yonder_macos_communication_enabled() {
    if (@available(macOS 12.0, *)) {
        SecTaskRef task = SecTaskCreateFromSelf(nullptr);
        if (!task) return false;
        id allowed = CFBridgingRelease(SecTaskCopyValueForEntitlement(
            task, CFSTR("com.apple.developer.usernotifications.communication"), nullptr));
        CFRelease(task);
        return [allowed isEqual:@YES];
    }
    return false;
}

API_AVAILABLE(macos(12.0))
static void botContent(UNNotificationContent *plain, NSDictionary *bot,
                       void (^deliver)(UNNotificationContent *)) {
    NSData *image = [[NSData alloc] initWithBase64EncodedString:bot[@"image"] options:0];
    if (!image.length) return deliver(plain);
    CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)image, nullptr);
    if (!source) return deliver(plain);
    NSDictionary *properties = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, nullptr));
    CFRelease(source);
    NSUInteger width = [properties[(__bridge NSString *)kCGImagePropertyPixelWidth] unsignedIntegerValue];
    NSUInteger height = [properties[(__bridge NSString *)kCGImagePropertyPixelHeight] unsignedIntegerValue];
    if (!width || !height || width > 2048 || height > 2048) return deliver(plain);

    NSString *identifier = bot[@"sender"];
    INPersonHandle *handle = [[INPersonHandle alloc] initWithValue:identifier type:INPersonHandleTypeUnknown];
    // Keep the same visible sender + task title if macOS derives the heading from the intent.
    INPerson *sender = [[INPerson alloc] initWithPersonHandle:handle nameComponents:nil displayName:plain.title
        image:[INImage imageWithImageData:image] contactIdentifier:nil customIdentifier:identifier];
    INSendMessageIntent *intent = [[INSendMessageIntent alloc] initWithRecipients:nil
        outgoingMessageType:INOutgoingMessageTypeOutgoingMessageText content:nil speakableGroupName:nil
        conversationIdentifier:plain.threadIdentifier serviceName:nil sender:sender attachments:nil];
    INInteraction *interaction = [[INInteraction alloc] initWithIntent:intent response:nil];
    interaction.direction = INInteractionDirectionIncoming;
    // Serialize the timeout and completion. The Rust sender must be consumed exactly once.
    __block bool finished = false;
    void (^finish)(bool) = ^(bool donated) {
        if (finished) return;
        finished = true;
        UNNotificationContent *updated = donated ? [plain contentByUpdatingWithProvider:intent error:nullptr] : nil;
        // Preserve the click route and read-withdrawal key even if the system adds metadata.
        if (![updated.userInfo[@"yonderTarget"] isEqual:plain.userInfo[@"yonderTarget"]] ||
            ![updated.threadIdentifier isEqual:plain.threadIdentifier] || ![updated.body isEqual:plain.body])
            return deliver(plain);
        deliver(updated);
    };
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 500 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        finish(false);
    });
    [interaction donateInteractionWithCompletion:^(NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{ finish(error == nil); });
    }];
}

extern "C" void yonder_macos_show_notification(const uint8_t *payload, size_t length, void *context,
                                              void (*callback)(void *, bool)) {
    if (@available(macOS 10.14, *)) {
        if (!isNotificationApp()) {
            callback(context, false);
            return;
        }
        NSData *data = [NSData dataWithBytes:payload length:length];
        NSDictionary *request = [NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr];
        if (![request isKindOfClass:NSDictionary.class]) {
            callback(context, false);
            return;
        }
        UNMutableNotificationContent *content = [UNMutableNotificationContent new];
        if ([request[@"conversationId"] isKindOfClass:NSString.class])
            content.threadIdentifier = request[@"conversationId"];
        content.title = request[@"title"];
        content.body = request[@"body"];
        if ([request[@"sound"] boolValue]) content.sound = UNNotificationSound.defaultSound;
        content.userInfo = @{@"yonderTarget": request[@"target"]};
        // Never attach a second thumbnail. Only signed communication builds can supply a sender.
        void (^deliver)(UNNotificationContent *) = ^(UNNotificationContent *display) {
            UNNotificationRequest *notification = [UNNotificationRequest requestWithIdentifier:request[@"identifier"]
                                                                                      content:display trigger:nil];
            [UNUserNotificationCenter.currentNotificationCenter addNotificationRequest:notification
                                                                 withCompletionHandler:^(NSError *error) {
                if (error) NSLog(@"Yonder notification delivery failed (%@ %ld)", error.domain, (long)error.code);
                callback(context, error == nil);
            }];
        };
        if (@available(macOS 12.0, *)) {
            if ([request[@"bot"] isKindOfClass:NSDictionary.class] && yonder_macos_communication_enabled())
                return botContent(content, request[@"bot"], deliver);
        }
        deliver(content);
    } else {
        callback(context, false);
    }
}

#endif

API_AVAILABLE(macos(10.14))
static void notificationPermission(bool request, void *context, void (*callback)(void *, int32_t)) {
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    void (^complete)(int32_t) = ^(int32_t status) {
        dispatch_async(dispatch_get_main_queue(), ^{
#if TARGET_OS_IOS
            if (status == 2 && [NSBundle.mainBundle objectForInfoDictionaryKey:@"YonderPushEnvironment"]) {
                [UIApplication.sharedApplication registerForRemoteNotifications];
            }
#endif
            callback(context, status);
        });
    };
    [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
        if (settings.authorizationStatus == UNAuthorizationStatusNotDetermined) {
            if (request) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound |
                                                              UNAuthorizationOptionBadge)
                                          completionHandler:^(BOOL granted, NSError *error) {
#if TARGET_OS_OSX
                        if (error) {
                            NSLog(@"Yonder notification authorization failed (%@ %ld)", error.domain, (long)error.code);
                            complete(0);
                            return;
                        }
#endif
                        complete(granted ? 2 : 1);
                    }];
                });
            } else {
                complete(0);
            }
        } else {
#if TARGET_OS_OSX
            // Authorized notifications may still be delivered quietly. Focus and screen sharing
            // can suppress a banner dynamically even when both of these settings allow one.
            if (settings.authorizationStatus != UNAuthorizationStatusDenied &&
                (settings.alertSetting == UNNotificationSettingDisabled || settings.alertStyle == UNAlertStyleNone)) {
                complete(3);
                return;
            }
#endif
            complete(settings.authorizationStatus == UNAuthorizationStatusDenied ? 1 : 2);
        }
    }];
}

extern "C" void yonder_apple_notification_permission(bool request, void *context,
                                                     void (*callback)(void *, int32_t)) {
#if TARGET_OS_OSX
    if (!isNotificationApp()) {
        callback(context, 0);
        return;
    }
#endif
    if (@available(macOS 10.14, *)) {
        notificationPermission(request, context, callback);
    } else {
        callback(context, 1);
    }
}
