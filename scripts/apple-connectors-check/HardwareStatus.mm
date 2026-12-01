#import <UIKit/UIKit.h>

extern "C" int32_t yonder_apple_contacts_status();
extern "C" int32_t yonder_apple_calendar_status();
extern "C" int32_t yonder_apple_reminders_status();
extern "C" int32_t yonder_apple_photos_status();
extern "C" int32_t yonder_apple_music_status(bool, bool);

@interface AppleStatusScene : UIResponder<UIWindowSceneDelegate>
@property(nonatomic, strong) UIWindow *window;
@end

@implementation AppleStatusScene
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
    self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
    UIViewController *controller = [UIViewController new];
    UILabel *label = [UILabel new];
    label.text = @"Yonder Apple permission status";
    label.textAlignment = NSTextAlignmentCenter;
    controller.view = label;
    self.window.rootViewController = controller;
    [self.window makeKeyAndVisible];
}

- (void)sceneDidBecomeActive:(UIScene *)scene {
    // These production preflight calls return only authorization states and never query personal data.
    NSDictionary *status = @{
        @"contacts": @(yonder_apple_contacts_status()),
        @"calendar": @(yonder_apple_calendar_status()),
        @"reminders": @(yonder_apple_reminders_status()),
        @"photos": @(yonder_apple_photos_status()),
        @"music": @(yonder_apple_music_status(false, false)),
    };
    NSString *path = [NSHomeDirectory() stringByAppendingPathComponent:@"Documents/status.json"];
    [[NSJSONSerialization dataWithJSONObject:status options:0 error:nil] writeToFile:path atomically:YES];
}
@end

@interface AppleStatusApp : UIResponder<UIApplicationDelegate>
@end
@implementation AppleStatusApp
@end

int main(int argc, char **argv) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, NSStringFromClass(AppleStatusApp.class));
    }
}
