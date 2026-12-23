// Standalone macOS fixture. No Apple events are sent and no media library is opened.
#import "../MacConnectorEvents.h"
#import "../AppleMusicIdentity.h"
#include <cassert>

static DescType failField;
static NSAppleEventDescriptor *fixtureRead(NSString *, NSAppleEventDescriptor *, DescType field, OSStatus *status) {
    *status = field == failField ? errAEEventNotPermitted : noErr;
    if (*status != noErr) return nil;
    switch (field) {
        case 'pTrk': return [NSAppleEventDescriptor recordDescriptor];
        case pName: return [NSAppleEventDescriptor descriptorWithString:@"Test song"];
        case 'pPIS': return [NSAppleEventDescriptor descriptorWithString:@"Test ID"];
        case 'pArt': return [NSAppleEventDescriptor descriptorWithString:@""];
        case 'pDur': return [NSAppleEventDescriptor descriptorWithDouble:120];
        case 'pPos': return [NSAppleEventDescriptor descriptorWithDouble:0];
        case 'pPlS': return [NSAppleEventDescriptor descriptorWithEnumCode:'kPSP'];
        default: abort();
    }
}
#define YonderEventRead fixtureRead
#import "../AppleMusic.mm"
#undef YonderEventRead

int main() {
    @autoreleasepool {
        assert([YonderMusicIdentity(@"123", 42) isEqual:@"123"]);
        assert([YonderMusicIdentity(nil, 42) isEqual:@"42"]);
        assert([YonderMusicIdentity(@"0", 42) isEqual:@"42"]);
        assert(![YonderMusicIdentity(@"0", 42) isEqual:YonderMusicIdentity(@"0", 43)]);
        assert(!YonderMusicIdentity(@"0", 0));
        OSStatus status = noErr;
        NSDictionary *track = nowPlaying(&status);
        assert(track && [track[@"positionSeconds"] isEqual:@0] && [track[@"artist"] isEqual:@""]);
        const DescType fields[] = {'pArt', 'pDur', 'pPos', 'pPlS'};
        for (DescType field : fields) {
            failField = field;
            assert(!nowPlaying(&status) && status == errAEEventNotPermitted);
        }
    }
}
