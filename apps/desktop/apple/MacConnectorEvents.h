#pragma once
#import "AppleResourceBridge.h"
#import <AppKit/AppKit.h>
#import <CoreServices/CoreServices.h>
#import <errno.h>
#import <signal.h>
#import <unistd.h>

static inline BOOL YonderHasLiveApp(NSString *bundleID) {
    for (NSRunningApplication *app in [NSRunningApplication runningApplicationsWithBundleIdentifier:bundleID]) {
        pid_t pid = app.processIdentifier;
        if (!app.terminated && pid > 0 && (kill(pid, 0) == 0 || errno == EPERM)) {
            return YES;
        }
    }
    return NO;
}

static inline int32_t YonderAutomationStatus(NSString *bundleID, bool prompt, bool start) {
    NSURL *url = [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:bundleID];
    if (!url) return AppleUnsupported;
    if (!YonderHasLiveApp(bundleID)) {
        if (!start) return AppleSourceUnavailable;
        __block BOOL launchFailed = NO;
        dispatch_semaphore_t ready = dispatch_semaphore_create(0);
        dispatch_async(dispatch_get_main_queue(), ^{
            NSWorkspaceOpenConfiguration *config = [NSWorkspaceOpenConfiguration configuration];
            config.activates = NO;
            config.hides = YES;
            config.promptsUserIfNeeded = NO;
            [NSWorkspace.sharedWorkspace openApplicationAtURL:url
                                                configuration:config
                                            completionHandler:^(NSRunningApplication *app, NSError *error) {
                if (error || !app) launchFailed = YES;
                dispatch_semaphore_signal(ready);
            }];
        });
        if (dispatch_semaphore_wait(ready, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) != 0 ||
            launchFailed) {
            return AppleSourceUnavailable;
        }
    }
    if (prompt) {
        void (^activateHost)(void) = ^{
            if (NSApp) [NSApp activateIgnoringOtherApps:YES];
        };
        if ([NSThread isMainThread]) activateHost();
        else dispatch_sync(dispatch_get_main_queue(), activateHost);
    }
    NSAppleEventDescriptor *target = [NSAppleEventDescriptor descriptorWithBundleIdentifier:bundleID];
    OSStatus status = AEDeterminePermissionToAutomateTarget(target.aeDesc, typeWildCard, typeWildCard, prompt);
    if (status == procNotFound && ![NSThread isMainThread]) {
        for (int attempt = 0; attempt < 10 && status == procNotFound; ++attempt) {
            usleep(150000);
            status = AEDeterminePermissionToAutomateTarget(target.aeDesc, typeWildCard, typeWildCard, prompt);
        }
    }
    switch (status) {
        case noErr: return AppleGranted;
        case errAEEventWouldRequireUserConsent: return AppleUndetermined;
        case errAEEventNotPermitted: return AppleDenied;
        case procNotFound: return AppleSourceUnavailable;
        default: return AppleSourceUnavailable;
    }
}

static inline NSAppleEventDescriptor *YonderEventObject(DescType kind, DescType form, NSAppleEventDescriptor *key,
        NSAppleEventDescriptor *container) {
    NSAppleEventDescriptor *object = [NSAppleEventDescriptor recordDescriptor];
    [object setDescriptor:[NSAppleEventDescriptor descriptorWithTypeCode:kind] forKeyword:keyAEDesiredClass];
    [object setDescriptor:[NSAppleEventDescriptor descriptorWithEnumCode:form] forKeyword:keyAEKeyForm];
    [object setDescriptor:key forKeyword:keyAEKeyData];
    [object setDescriptor:container ?: [NSAppleEventDescriptor nullDescriptor] forKeyword:keyAEContainer];
    return [object coerceToDescriptorType:typeObjectSpecifier];
}

static inline NSAppleEventDescriptor *YonderEventProperty(NSAppleEventDescriptor *object, DescType field) {
    return YonderEventObject(cProperty, formPropertyID, [NSAppleEventDescriptor descriptorWithTypeCode:field], object);
}

static inline NSAppleEventDescriptor *YonderEventSend(NSString *bundleID, AEEventClass suite, AEEventID action,
        NSDictionary *parameters, OSStatus *status) {
    NSAppleEventDescriptor *target = [NSAppleEventDescriptor descriptorWithBundleIdentifier:bundleID];
    NSAppleEventDescriptor *event = [NSAppleEventDescriptor appleEventWithEventClass:suite eventID:action
        targetDescriptor:target returnID:kAutoGenerateReturnID transactionID:kAnyTransactionID];
    for (NSNumber *key in parameters) [event setParamDescriptor:parameters[key] forKeyword:key.unsignedIntValue];
    AppleEvent raw = {typeNull, nullptr};
    *status = AESendMessage(event.aeDesc, &raw, kAEWaitReply | kAEDoNotPromptForUserConsent, 120);
    if (*status != noErr) return nil;
    NSAppleEventDescriptor *response = [[NSAppleEventDescriptor alloc] initWithAEDescNoCopy:&raw];
    *status = [[response paramDescriptorForKeyword:keyErrorNumber] int32Value];
    return *status == noErr ? [response paramDescriptorForKeyword:keyDirectObject] : nil;
}

static inline NSAppleEventDescriptor *YonderEventRead(NSString *bundleID, NSAppleEventDescriptor *object,
        DescType field, OSStatus *status) {
    return YonderEventSend(bundleID, kAECoreSuite, kAEGetData,
        @{@(keyDirectObject): YonderEventProperty(object, field)}, status);
}

static inline int32_t YonderAutomationError(OSStatus status) {
    if (status == errAEEventNotPermitted || status == errAEEventWouldRequireUserConsent) return ApplePermissionDenied;
    if (status == errAENoSuchObject) return AppleNotFound;
    if (status == procNotFound) return AppleUnavailable;
    return AppleReadFailed;
}
