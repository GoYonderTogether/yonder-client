// Synthetic Music event transport. No calls to MediaPlayer or a running Music app.
#import "../MacConnectorEvents.h"
#include <cassert>

static int operations;
static AEEventID lastAction;
static bool duplicate;
static bool deny;
static NSString *selected = @"local-2";
static NSString *changeDuringRead;
static NSString *afterDispatch;
static int writes;

static int32_t checkAccess(NSString *, bool prompt, bool start) {
    assert(!prompt && !start);
    return deny ? AppleDenied : AppleGranted;
}

static NSAppleEventDescriptor *readProperty(NSString *, NSAppleEventDescriptor *item, DescType field, OSStatus *status) {
    ++operations;
    *status = noErr;
    switch (field) {
        case 'pTrk': return [NSAppleEventDescriptor descriptorWithString:selected];
        case 'pMdK': return [NSAppleEventDescriptor descriptorWithEnumCode:'kMdS'];
        case 'pPIS':
            if (changeDuringRead) { selected = changeDuringRead; changeDuringRead = nil; }
            return item;
        case pName: return [NSAppleEventDescriptor descriptorWithString:@"Same name"];
        case 'pArt': return [NSAppleEventDescriptor descriptorWithString:@"Artist"];
        default: abort();
    }
}

static NSAppleEventDescriptor *sendEvent(NSString *, AEEventClass suite, AEEventID action,
                                         NSDictionary *args, OSStatus *status) {
    ++operations;
    *status = noErr;
    if (action == 'Srch' || action == kAEGetData) {
        assert(args[@(keyDirectObject)] != nil);
        NSAppleEventDescriptor *list = [NSAppleEventDescriptor listDescriptor];
        if (action == 'Srch') {
            assert(suite == 'hook');
            assert([[args[@(DescType('pTrm'))] stringValue] isEqual:@"Same"]);
            assert([args[@(DescType('pAre'))] enumCodeValue] == 'kSrS');
        } else assert(suite == kAECoreSuite);
        if (action == 'Srch' || duplicate) [list insertDescriptor:[NSAppleEventDescriptor descriptorWithString:@"local-1"] atIndex:0];
        [list insertDescriptor:[NSAppleEventDescriptor descriptorWithString:@"local-2"] atIndex:0];
        return list;
    }
    assert(suite == 'hook');
    if (action == 'Play') assert([[args[@(keyDirectObject)] stringValue] isEqual:@"local-2"]);
    else assert(args.count == 0);
    lastAction = action;
    ++writes;
    if (afterDispatch) { selected = afterDispatch; afterDispatch = nil; }
    return nil;
}
#define YonderAutomationStatus checkAccess
#define YonderEventRead readProperty
#define YonderEventSend sendEvent
#define YONDER_APPLE_ACTION_FIXTURE 1
#import "../AppleMusicLibrary.mm"

static bool confirm, active;
static int prompts, result;
static NSDictionary *payload;
static dispatch_semaphore_t done;
void YonderConfirmWrite(NSString *title, NSString *preview, void (^complete)(BOOL)) {
    assert(title.length && preview.length && ![title containsString:@"Same"]);
    ++prompts;
    complete(confirm);
}

static void run(const char *name, NSString *args, int expected) {
    done = dispatch_semaphore_create(0);
    yonder_apple_music_library(name, args.UTF8String, nullptr, [](void *) { return active; },
        [](void *, int32_t status, const void *bytes, size_t length) {
            result = status;
            payload = length ? [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:bytes length:length]
                options:0 error:nil] : nil;
            dispatch_semaphore_signal(done);
        });
    assert(!dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 2*NSEC_PER_SEC)));
    assert(result == expected);
    if (expected == AppleOK) assert([payload[@"kind"] isEqual:@(name)]);
    else assert(!payload);
}
#undef YonderAutomationStatus
#undef YonderEventRead
#undef YonderEventSend

int main() {
    @autoreleasepool {
        run("apple_music_library_current", @"{}", ApplePermissionDenied);
        active = true;
        run("apple_music_library_search", @"{\"title\":\"Same\",\"limit\":true}", AppleInvalidInput);
        run("apple_music_library_current", @"{\"confirm\":true}", AppleInvalidInput);
        assert(!prompts);
        run("apple_music_library_search", @"{\"title\":\"Same\"}", AppleCancelled);
        run("apple_music_library_play", @"{\"id\":\"local-2\",\"action\":\"play\"}", AppleCancelled);
        assert(prompts == 2 && !operations);
        using Use = MusicLibraryUse;
        NSDictionary *page = nil;
        MusicLibraryGrant readOnly = ^bool(Use use, NSString *) { return use == Use::Search; };
        MusicLibraryGrant allowed = ^bool(Use, NSString *) { return true; };
        NSString *current = @"stale";
        assert(YonderLibraryCurrentID(readOnly, &current) == ApplePermissionDenied && !current);
        assert(YonderLibrarySearch(@"Same", 0, 1, nil, &page) == ApplePermissionDenied);
        assert(YonderLibrarySearch(@" ", 0, 1, allowed, &page) == AppleInvalidInput);
        assert(YonderLibraryPlayback(Use::PlaySong, @"local-2", readOnly) == ApplePermissionDenied);
        deny = true;
        assert(YonderLibraryPlayback(Use::Next, @"local-2", allowed) == ApplePermissionDenied);
        deny = false;
        assert(!operations && !page);
        assert(YonderLibrarySearch(@"Same", 0, 1, readOnly, &page) == AppleOK);
        assert([page[@"tracks"][0][@"id"] isEqual:@"local-1"] && [page[@"more"] boolValue]);
        assert(YonderLibrarySearch(@"Same", [page[@"nextOffset"] unsignedIntegerValue], 1, readOnly, &page) == AppleOK);
        assert([page[@"tracks"][0][@"id"] isEqual:@"local-2"] && ![page[@"more"] boolValue]);
        __block bool valid = true;
        MusicLibraryGrant revoked = ^bool(Use, NSString *) { bool prior = valid; valid = false; return prior; };
        assert(YonderLibraryCurrentID(revoked, &current) == ApplePermissionDenied && !current);
        valid = true;
        assert(YonderLibraryCurrentID(allowed, &current) == AppleOK && [current isEqual:@"local-2"]);
        assert(YonderLibraryPlayback(Use::PlaySong, @"local-2", revoked) == ApplePermissionDenied);
        assert(YonderLibraryPlayback(Use::PlaySong, @"local-1", allowed) == AppleConflict);
        assert(YonderLibraryPlayback(Use::Next, @"local-1", allowed) == AppleConflict);
        duplicate = true;
        assert(YonderLibraryPlayback(Use::PlaySong, @"local-2", allowed) == AppleNotFound);
        duplicate = false;
        assert(!lastAction);
        assert(YonderLibraryPlayback(Use::PlaySong, @"local-2", allowed) == AppleOK && lastAction == 'Play');
        assert(YonderLibraryPlayback(Use::Next, current, allowed) == AppleOK && lastAction == 'Next');
        assert(YonderLibraryPlayback(Use::Previous, current, allowed) == AppleOK && lastAction == 'Prev');
        confirm = true;
        run("apple_music_library_search", @"{\"title\":\"Same\",\"limit\":1}", AppleOK);
        assert([payload[@"nextOffset"] isEqual:@1]);
        run("apple_music_library_current", @"{}", AppleOK);
        assert([payload[@"id"] isEqual:@"local-2"]);
        run("apple_music_library_play", @"{\"id\":\"local-2\",\"action\":\"play\"}", AppleOK);
        assert(prompts == 5 && lastAction == 'Play' && [payload[@"dispatched"] boolValue] && !payload[@"playing"]);

        // The old track object can still answer property reads after Music switches tracks.
        int prior = writes;
        changeDuringRead = @"local-1";
        run("apple_music_library_play", @"{\"id\":\"local-2\",\"action\":\"next\"}", AppleConflict);
        assert(writes == prior);
        changeDuringRead = @"local-2";
        run("apple_music_library_current", @"{}", AppleConflict);

        // A write response never supplies evidence of playback. Read back only on fresh consent.
        auto check = [](NSString *action, NSString *before, NSString *observed) {
            NSString *target = [action isEqual:@"play"] ? @"local-2" : before;
            selected = before;
            afterDispatch = observed;
            const int count = prompts, sent = writes;
            run("apple_music_library_play", [NSString stringWithFormat:
                @"{\"id\":\"%@\",\"action\":\"%@\"}", target, action], AppleOK);
            assert(writes == sent + 1 && prompts == count + 1);
            assert(payload.count == 4 && [payload[@"dispatched"] boolValue] &&
                [payload[@"id"] isEqual:target] && [payload[@"action"] isEqual:action]);
            int reads = operations;
            confirm = false;
            run("apple_music_library_current", @"{}", AppleCancelled);
            assert(operations == reads);
            confirm = true;
            run("apple_music_library_current", @"{}", AppleOK);
            assert([payload[@"id"] isEqual:observed] && writes == sent + 1 && prompts == count + 3);
        };
        check(@"play", @"local-1", @"local-1");
        check(@"play", @"local-1", @"local-2");
        check(@"next", @"local-2", @"local-1");
        check(@"previous", @"local-1", @"local-1");
        check(@"previous", @"local-1", @"local-2");
    }
}
