// Isolated fixtures for the production Notes and Music bridges. Run via macos-real-apps.sh.
#import "AppleWriteConfirm.h"
#import "MacConnectorEvents.h"
#import <ApplicationServices/ApplicationServices.h>

extern "C" int yonder_notes_status(bool, bool);
extern "C" void yonder_apple_notes_write(const char *, const char *, void *, YonderAppleWriteAllowed, YonderAppleReply);
extern "C" void yonder_notes_execute(bool, int, int, const char *, void *, YonderAppleReply);
extern "C" int32_t yonder_apple_music_status(bool, bool);
extern "C" void yonder_apple_music_read(void *, YonderAppleReply);
extern "C" void yonder_apple_music_write(const char *, const char *, void *, YonderAppleWriteAllowed, YonderAppleReply);

void YonderConfirmWrite(NSString *title, NSString *preview, void (^complete)(BOOL)) {
    BOOL fixture = [preview hasPrefix:@"YONDER-QA-"];
    fprintf(stdout, "confirmation %s fixture=%s\n", title.UTF8String, fixture ? "yes" : "no");
    complete(fixture);
}

struct Result {
    dispatch_semaphore_t ready = dispatch_semaphore_create(0);
    NSDictionary *value;
};

static void receive(void *context, int32_t status, const void *bytes, size_t size) {
    Result *result = static_cast<Result *>(context);
    NSDictionary *payload = status == AppleOK && bytes ?
        [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:bytes length:size] options:0 error:nil] : nil;
    result->value = @{@"status": @(status), @"payload": payload ?: @{}};
    dispatch_semaphore_signal(result->ready);
}

static NSString *json(NSDictionary *data) {
    return [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:data options:0 error:nil]
                                 encoding:NSUTF8StringEncoding];
}

static NSDictionary *run(void (^start)(Result *), NSString *step) {
    Result result;
    start(&result);
    dispatch_semaphore_wait(result.ready, DISPATCH_TIME_FOREVER);
    printf("%s %s\n", step.UTF8String, json(result.value).UTF8String);
    return result.value;
}

static bool allowTestWrite(void *) { return true; }

static NSDictionary *write(NSString *operation, NSDictionary *args, bool music = false) {
    return run(^(Result *result) {
        auto bridge = music ? yonder_apple_music_write : yonder_apple_notes_write;
        bridge(operation.UTF8String, json(args).UTF8String, result, allowTestWrite, receive);
    }, operation);
}

static NSDictionary *readNote(NSString *idValue) {
    return run(^(Result *result) {
        yonder_notes_execute(false, 0, 0, idValue.UTF8String, result, receive);
    }, @"apple_notes_read")[@"payload"];
}

static NSAppleEventDescriptor *script(NSString *source) {
    NSDictionary *error;
    NSAppleEventDescriptor *value = [[[NSAppleScript alloc] initWithSource:source] executeAndReturnError:&error];
    if (!value) fprintf(stderr, "native script error %ld\n", [error[NSAppleScriptErrorNumber] longValue]);
    return value;
}

static bool good(NSDictionary *result) { return [result[@"status"] intValue] == AppleOK; }

static NSUInteger sheetCount(AXUIElementRef window) {
    CFTypeRef children = nullptr;
    AXUIElementCopyAttributeValue(window, kAXChildrenAttribute, &children);
    NSArray *items = CFBridgingRelease(children);
    NSUInteger sheets = 0;
    for (id child in items) {
        CFTypeRef role = nullptr;
        AXUIElementCopyAttributeValue((__bridge AXUIElementRef)child, kAXRoleAttribute, &role);
        if (role && CFEqual(role, kAXSheetRole)) sheets++;
        if (role) CFRelease(role);
    }
    return sheets;
}

static int uiState() {
    if (!AXIsProcessTrusted()) {
        puts("Background Accessibility is unavailable for this QA app");
        return 3;
    }
    for (NSString *bundle in @[@"com.apple.Notes", @"com.apple.Music"]) {
        NSRunningApplication *app = [NSRunningApplication runningApplicationsWithBundleIdentifier:bundle].firstObject;
        if (!app) { printf("%s not running\n", bundle.UTF8String); continue; }
        AXUIElementRef application = AXUIElementCreateApplication(app.processIdentifier);
        CFTypeRef value = nullptr;
        const AXError result = AXUIElementCopyAttributeValue(application, kAXWindowsAttribute, &value);
        CFRelease(application);
        NSArray *windows = CFBridgingRelease(value);
        NSUInteger modal = 0, sheets = 0;
        for (id window in windows) {
            AXUIElementRef element = (__bridge AXUIElementRef)window;
            CFTypeRef attribute = nullptr;
            AXUIElementCopyAttributeValue(element, kAXModalAttribute, &attribute);
            if (attribute && CFEqual(attribute, kCFBooleanTrue)) modal++;
            if (attribute) CFRelease(attribute);
            sheets += sheetCount(element);
        }
        printf("%s windows status=%d count=%lu modal=%lu sheets=%lu\n", bundle.UTF8String, result,
               (unsigned long)windows.count, (unsigned long)modal, (unsigned long)sheets);
    }
    return 0;
}

static int notesProbe(NSString *knownId) {
    if (yonder_notes_status(false, false) != 0) return 3;
    OSStatus status = noErr;
    auto reference = YonderEventObject('note', formUniqueID,
        [NSAppleEventDescriptor descriptorWithString:knownId], nil);
    const DescType fields[] = {'pwpr', 'text', 'body'};
    const char *names[] = {"pwpr", "text", "body"};
    for (NSUInteger i = 0; i < sizeof(fields) / sizeof(*fields); i++) {
        auto reply = YonderEventRead(@"com.apple.Notes", reference, fields[i], &status);
        printf("Notes exact fixture %s status=%d descriptor=0x%08x textLength=%lu locked=%s\n",
            names[i], (int)status, (unsigned)reply.descriptorType,
            (unsigned long)(i == 0 ? 0 : reply.stringValue.length),
            i == 0 && reply ? (reply.booleanValue ? "yes" : "no") : "n/a");
    }
    return 0;
}

static int checkMusicFixture(NSString *title) {
    auto count = script([NSString stringWithFormat:
        @"tell application id \"com.apple.Music\" to count file tracks of library playlist 1 whose name is \"%@\"", title]);
    if (!count) return 1;
    printf("Music exact fixture %s count=%d\n", title.UTF8String, count.int32Value);
    return count.int32Value == 0 ? 0 : 1;
}

static int cleanupMusic(NSString *title) {
    auto value = script([NSString stringWithFormat:
        @"tell application id \"com.apple.Music\"\n"
         "set fixtures to (every file track of library playlist 1 whose name is \"%@\")\n"
         "repeat with fixture in fixtures\n"
         "try\nif persistent ID of current track is persistent ID of fixture then stop\nend try\n"
         "delete fixture\nend repeat\n"
         "return count of (every file track of library playlist 1 whose name is \"%@\")\nend tell", title, title]);
    printf("Music matching fixture tracks remaining=%d verified=%s\n", value.int32Value, value ? "yes" : "no");
    return value && value.int32Value == 0 ? 0 : 1;
}

static int notes(NSString *title) {
    if (yonder_notes_status(false, false) != 0) return 3;
    printf("Notes fixture %s\n", title.UTF8String);
    auto creation = write(@"apple_notes_create", @{@"title": title, @"content": @"Alpha original\nBeta original"});
    NSString *idValue = creation[@"payload"][@"id"];
    if (!good(creation) || !idValue.length) {
        auto cleanup = script([NSString stringWithFormat:
            @"tell application id \"com.apple.Notes\"\n"
             "delete (every note whose name is \"%@\")\n"
             "return count of (every note whose name is \"%@\")\nend tell", title, title]);
        printf("Notes exact-title cleanup verified=%s\n", cleanup && cleanup.int32Value == 0 ? "yes" : "no");
        return 1;
    }
    for (NSString *field in @[@"body", @"plaintext", @"password protected"]) {
        auto value = script([NSString stringWithFormat:
            @"tell application id \"com.apple.Notes\" to get %@ of note id \"%@\"", field, idValue]);
        printf("Notes native %s %s\n", field.UTF8String, value.stringValue.UTF8String ?: "(missing)");
    }
    NSDictionary *before = readNote(idValue);
    bool ok = [before[@"text"] containsString:@"Alpha original"] && [before[@"text"] containsString:@"Beta original"] &&
        [before[@"attachments"] count] == 0 && [before[@"version"] length] > 0;
    if (ok) ok = good(write(@"apple_notes_append", @{@"id": idValue, @"expectedHash": before[@"version"],
        @"content": @"Gamma appended"}));
    NSDictionary *appended = ok ? readNote(idValue) : nil;
    if (ok) ok = [appended[@"version"] length] > 0 && [appended[@"text"] containsString:@"Gamma appended"] &&
        good(write(@"apple_notes_replace", @{@"id": idValue, @"expectedHash": appended[@"version"],
            @"oldString": @"Beta original", @"newString": @"Delta replacement"}));
    if (ok) {
        NSDictionary *after = readNote(idValue);
        NSString *native = script([NSString stringWithFormat:
            @"tell application id \"com.apple.Notes\" to get body of note id \"%@\"", idValue]).stringValue;
        printf("Notes native body %s\n", native.UTF8String ?: "(missing)");
        ok = [native containsString:title] && [native containsString:@"Alpha original"] &&
            [native containsString:@"Gamma appended"] && [native containsString:@"Delta replacement"] &&
            ![native containsString:@"Beta original"] && [after[@"attachments"] count] == 0;
    }
    // Delete only the identifier returned by the fixture creation.
    auto deleted = script([NSString stringWithFormat:
        @"tell application id \"com.apple.Notes\"\ndelete note id \"%@\"\nreturn true\nend tell", idValue]);
    printf("Notes deleted test note %s\n", deleted.booleanValue ? "yes" : "no");
    return ok && deleted.booleanValue ? 0 : 1;
}

static NSDictionary *readMusic(void) {
    return run(^(Result *result) { yonder_apple_music_read(result, receive); }, @"apple_music_read")[@"payload"][@"track"];
}

static int music(NSString *title, NSString *wave) {
    if (yonder_apple_music_status(false, false) != AppleGranted) return 3;
    // Never read an existing track's metadata. Leave Music alone whenever a queue is active.
    OSStatus status = noErr;
    auto state = YonderEventRead(@"com.apple.Music", nil, 'pPlS', &status);
    if (status != noErr || state.enumCodeValue != 'kPSS') {
        fprintf(stderr, "Music is not stopped; test did not change playback\n");
        return 4;
    }
    auto current = YonderEventRead(@"com.apple.Music", nil, 'pTrk', &status);
    if (current && current.descriptorType != typeNull && current.descriptorType != 'msng') {
        fprintf(stderr, "Music has a current track; test did not change playback\n");
        return 4;
    }
    if (![NSFileManager.defaultManager moveItemAtPath:wave
                                             toPath:[[wave stringByDeletingLastPathComponent]
                                                 stringByAppendingPathComponent:[title stringByAppendingString:@".wav"]]
                                              error:nil]) return 1;
    wave = [[wave stringByDeletingLastPathComponent] stringByAppendingPathComponent:[title stringByAppendingString:@".wav"]];
    printf("Music fixture %s\n", title.UTF8String);
    auto idValue = script([NSString stringWithFormat:
        @"set fixtureFile to (POSIX file \"%@\") as alias\n"
         "tell application id \"com.apple.Music\"\nset added to add {fixtureFile}\n"
         "try\nreturn persistent ID of first item of added\non error\nreturn persistent ID of added\nend try\nend tell",
        wave]).stringValue;
    if (!idValue.length) {
        [NSFileManager.defaultManager removeItemAtPath:wave error:nil];
        return 1;
    }
    NSString *trackSelector = [NSString stringWithFormat:
        @"first file track of library playlist 1 whose persistent ID is \"%@\"", idValue];
    bool ok = script([NSString stringWithFormat:
        @"tell application id \"com.apple.Music\"\nplay (%@)\nreturn true\nend tell", trackSelector]).booleanValue;
    NSDictionary *track = nil;
    for (int attempt = 0; ok && attempt < 10; attempt++) {
        track = readMusic();
        if ([track[@"title"] isEqual:title] && [track[@"state"] isEqual:@"playing"]) break;
        [NSThread sleepForTimeInterval:0.2];
    }
    ok = [track[@"title"] isEqual:title] && [track[@"state"] isEqual:@"playing"] && [track[@"version"] length] > 0;
    if (ok) ok = good(write(@"apple_music_playback", @{@"action": @"pause", @"expectedHash": track[@"version"]}, true));
    if (ok) ok = [readMusic()[@"state"] isEqual:@"paused"];
    if (ok) ok = good(write(@"apple_music_playback", @{@"action": @"seek", @"seconds": @12,
        @"expectedHash": track[@"version"]}, true));
    if (ok) {
        NSDictionary *seek = readMusic();
        ok = [seek[@"title"] isEqual:title] && fabs([seek[@"positionSeconds"] doubleValue] - 12) < 1;
    }
    if (ok) ok = good(write(@"apple_music_playback", @{@"action": @"play", @"expectedHash": track[@"version"]}, true));
    if (ok) ok = [readMusic()[@"state"] isEqual:@"playing"];
    // Only stop if the fixture remains the current track. Remove exactly the imported track.
    auto cleanup = script([NSString stringWithFormat:
        @"tell application id \"com.apple.Music\"\ntry\n"
         "if persistent ID of current track is \"%@\" then stop\nend try\ndelete (%@)\nreturn true\nend tell",
        idValue, trackSelector]);
    [NSFileManager.defaultManager removeItemAtPath:wave error:nil];
    printf("Music removed imported fixture %s\n", cleanup.booleanValue ? "yes" : "no");
    return ok && cleanup.booleanValue ? 0 : 1;
}

int main(int argc, char **argv) {
    @autoreleasepool {
        setlinebuf(stdout);
        if (argc < 2) return 2;
        const NSString *mode = [NSString stringWithUTF8String:argv[1]];
        if ([mode isEqual:@"authorize"]) {
            int notesPermission = yonder_notes_status(true, false);
            int musicPermission = yonder_apple_music_status(true, false);
            printf("Notes permission=%d Music permission=%d\n", notesPermission, musicPermission);
            return notesPermission == 0 && musicPermission == AppleGranted ? 0 : 3;
        }
        if ([mode isEqual:@"status"]) {
            printf("Notes permission=%d Music permission=%d\n",
                yonder_notes_status(false, false), yonder_apple_music_status(false, false));
            return 0;
        }
        NSString *title = [@"YONDER-QA-" stringByAppendingString:NSUUID.UUID.UUIDString];
        int outcome = 2;
        if ([mode isEqual:@"ui-state"]) outcome = uiState();
        if ([mode isEqual:@"notes-probe"] && argc == 3)
            outcome = notesProbe([NSString stringWithUTF8String:argv[2]]);
        if (([mode isEqual:@"cleanup-music"] || [mode isEqual:@"check-music"]) && argc == 3 && yonder_apple_music_status(false, false) == AppleGranted) {
            NSString *fixtureName = [NSString stringWithUTF8String:argv[2]];
            NSRegularExpression *knownTitle = [NSRegularExpression regularExpressionWithPattern:
                @"^YONDER-QA-([0-9A-F-]{36}|40s)$" options:0 error:nil];
            if ([knownTitle numberOfMatchesInString:fixtureName options:0 range:NSMakeRange(0, fixtureName.length)] == 1)
                outcome = [mode isEqual:@"cleanup-music"] ? cleanupMusic(fixtureName) : checkMusicFixture(fixtureName);
        }
        if ([mode isEqual:@"notes"]) outcome = notes(title);
        if ([mode isEqual:@"music"] && argc == 3) outcome = music(title, [NSString stringWithUTF8String:argv[2]]);
        printf("fixture outcome=%d\n", outcome);
        return outcome;
    }
}
