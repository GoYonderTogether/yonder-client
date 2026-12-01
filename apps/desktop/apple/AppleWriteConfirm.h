#pragma once
#import "AppleResourceBridge.h"
#if TARGET_OS_OSX
#import <AppKit/AppKit.h>
#else
#import <UIKit/UIKit.h>
#endif

typedef bool (*YonderAppleWriteAllowed)(void *);

#if defined(YONDER_APPLE_ACTION_FIXTURE) && !defined(YONDER_APPLE_ACTION_UI_FIXTURE)
void YonderConfirmWrite(NSString *title, NSString *preview, void (^complete)(BOOL));
#else
static inline void YonderConfirmWrite(NSString *title, NSString *preview, void (^complete)(BOOL)) {
    dispatch_async(dispatch_get_main_queue(), ^{
        BOOL chinese = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
#if TARGET_OS_OSX
        NSWindow *window = NSApp.keyWindow;
        if (!NSApp.isActive || !window || window.attachedSheet) { complete(NO); return; }
        NSAlert *alert = [NSAlert new];
        alert.messageText = title;
        alert.informativeText = preview;
        [alert addButtonWithTitle:chinese ? @"确认" : @"Confirm"];
        [alert addButtonWithTitle:chinese ? @"取消" : @"Cancel"];
        [alert beginSheetModalForWindow:window completionHandler:^(NSModalResponse response) {
            complete(response == NSAlertFirstButtonReturn);
        }];
#else
        UIViewController *presenter = nil;
        for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
            if (scene.activationState != UISceneActivationStateForegroundActive ||
                ![scene isKindOfClass:UIWindowScene.class]) continue;
            UIWindowScene *windowScene = (UIWindowScene *)scene;
            for (UIWindow *window in windowScene.windows) {
                if (window.isKeyWindow) presenter = window.rootViewController;
            }
        }
        if (!presenter || presenter.presentedViewController) { complete(NO); return; }
        UIAlertController *alert = [UIAlertController alertControllerWithTitle:title message:preview
                                                                   preferredStyle:UIAlertControllerStyleAlert];
        [alert addAction:[UIAlertAction actionWithTitle:chinese ? @"取消" : @"Cancel" style:UIAlertActionStyleCancel
                                                handler:^(UIAlertAction *) { complete(NO); }]];
        [alert addAction:[UIAlertAction actionWithTitle:chinese ? @"确认" : @"Confirm" style:UIAlertActionStyleDefault
                                                handler:^(UIAlertAction *) { complete(YES); }]];
        [presenter presentViewController:alert animated:YES completion:nil];
#endif
    });
}

#endif
