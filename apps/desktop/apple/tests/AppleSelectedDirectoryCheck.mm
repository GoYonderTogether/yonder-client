#import "../AppleSelectedDirectory.h"
#include <cassert>

using namespace YonderSelectedDirectory;

// Fake only the picker's scope. Coordination, directory traversal and reads use a synthetic root.
@interface PickerSelection : NSObject
@property(strong) NSURL *absoluteURL;
@property BOOL grant;
@property NSUInteger starts;
@property NSUInteger stops;
@end
@implementation PickerSelection
- (BOOL)isFileURL { return YES; }
- (BOOL)startAccessingSecurityScopedResource { self.starts++; return self.grant; }
- (void)stopAccessingSecurityScopedResource { self.stops++; }
- (NSData *)bookmarkDataWithOptions:(NSURLBookmarkCreationOptions)options
    includingResourceValuesForKeys:(NSArray *)keys relativeToURL:(NSURL *)url error:(NSError **)error {
    return [self.absoluteURL bookmarkDataWithOptions:options includingResourceValuesForKeys:keys relativeToURL:url error:error];
}
@end

int main() {
    @autoreleasepool {
        NSFileManager *fm = NSFileManager.defaultManager;
        NSString *base = [NSTemporaryDirectory() stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
        NSString *root = [base stringByAppendingPathComponent:@"picked"];
        NSString *sub = [root stringByAppendingPathComponent:@"子目录"];
        assert([fm createDirectoryAtPath:sub withIntermediateDirectories:YES attributes:nil error:nil]);
        @try {
            NSString *outside = [base stringByAppendingPathComponent:@"outside"];
            assert([@"other" writeToFile:outside atomically:YES encoding:NSUTF8StringEncoding error:nil]);
            assert([fm createSymbolicLinkAtPath:[root stringByAppendingPathComponent:@"link"] withDestinationPath:outside error:nil]);
            assert([fm createSymbolicLinkAtPath:[root stringByAppendingPathComponent:@"up"] withDestinationPath:base error:nil]);
            assert(!detail::component(@"bad\nfile") && !detail::component(@"bad\0file"));
            assert(mkfifo([root stringByAppendingPathComponent:@"pipe"].fileSystemRepresentation, 0600) == 0);
            NSData *bytes = [NSData dataWithBytes:"a\0b" length:3];
            assert([bytes writeToFile:[sub stringByAppendingPathComponent:@"A.bin"] atomically:YES]);
            assert([[NSData data] writeToFile:[sub stringByAppendingPathComponent:@"empty"] atomically:YES]);

            PickerSelection *picker = [PickerSelection new];
            picker.absoluteURL = [NSURL fileURLWithPath:root isDirectory:YES];
            NSURL *selection = (NSURL *)picker;
            Check allow = ^{ return Status::ok; };
            Check deny = ^{ return Status::denied; };
            assert(bookmark(selection, nullptr).status == Status::denied);
            assert(bookmark(selection, deny).status == Status::denied && picker.starts == 0);
            assert(bookmark(selection, allow).status == Status::denied && picker.stops == 0);
            assert(detail::access(selection, @"", true, nil, 0, allow).status == Status::denied);
            assert(picker.starts == 2 && picker.stops == 0);
            picker.grant = YES;
            Result saved = bookmark(selection, allow);
            assert(saved.status == Status::ok && saved.bytes.length);
            // Drop the picker and re-open the on-disk bookmark. Only the OS security
            // scope is simulated. The URL, coordinator, paths and file bytes are real.
            NSString *record = [base stringByAppendingPathComponent:@"bookmark"];
            assert([saved.bytes writeToFile:record atomically:YES]);
            NSURL *resolved = nil;
            assert(detail::resolveFolder([NSData dataWithContentsOfFile:record], &resolved) == Status::ok);
            PickerSelection *restored = [PickerSelection new];
            restored.absoluteURL = resolved;
            restored.grant = YES;
            auto restoredRead = [&] {
                return detail::access((NSURL *)restored, @"子目录/A.bin", false, nil, 3, allow);
            };
            assert([restoredRead().bytes isEqual:bytes]);
            restored.grant = NO;
            assert(restoredRead().status == Status::denied);
            restored.grant = YES;
            NSString *moved = [base stringByAppendingPathComponent:@"offline"];
            assert([fm moveItemAtPath:root toPath:moved error:nil]);
            assert(restoredRead().status == Status::unavailable);
            assert([fm moveItemAtPath:moved toPath:root error:nil]);
            assert([restoredRead().bytes isEqual:bytes]);
            assert([fm moveItemAtPath:root toPath:moved error:nil]);
            assert([bytes writeToFile:root atomically:YES]);
            assert(restoredRead().status == Status::stale);
            assert([fm removeItemAtPath:root error:nil]);
            assert([fm moveItemAtPath:moved toPath:root error:nil]);
            assert(restored.starts == restored.stops + 1);
            assert(list(saved.bytes, @"", nil, deny).status == Status::denied);
            assert(readFile(saved.bytes, @"empty", 8, deny).status == Status::denied);
            assert(list(bytes, @"", nil, allow).status == Status::stale);
            assert(detail::probe(bytes) == Status::stale);
            assert(detail::openFailure(EACCES) == Status::denied);
            assert(detail::openFailure(EPERM) == Status::denied);
            assert(detail::openFailure(ENOTCONN) == Status::unavailable);
            assert(detail::openFailure(ELOOP) == Status::stale);
            Result rootItems = detail::access(selection, @"", true, nil, 0, allow);
            assert(rootItems.status == Status::ok && rootItems.entries.count == 1);
            assert([rootItems.entries[0][@"relativePath"] isEqual:@"子目录"] && [rootItems.entries[0][@"directory"] boolValue]);
            Result matches = detail::access(selection, @"子目录", true, @"a.BIN", 0, allow);
            assert(matches.status == Status::ok && matches.entries.count == 1);
            assert([matches.entries[0][@"relativePath"] isEqual:@"子目录/A.bin"]);
            assert([matches.entries[0][@"size"] integerValue] == 3);
            auto read = [&](NSString *path, NSUInteger limit) { return detail::access(selection, path, false, nil, limit, allow); };
            assert([read(@"子目录/A.bin", 3).bytes isEqual:bytes]);
            assert(read(@"子目录/A.bin", 2).status == Status::tooLarge);
            Result empty = read(@"子目录/empty", 0);
            assert(empty.status == Status::ok && empty.bytes && empty.bytes.length == 0);
            for (NSString *bad in @[@"", @"/outside", @"../outside", @"./x", @"子目录//empty", @"子目录/../link",
                @"子目录/empty\0other", @"子目录\\empty", @"up/outside", @"link", @"pipe", @"子目录"]) {
                Result attempt = read(bad, 64);
                assert(attempt.status != Status::ok && !attempt.bytes);
            }
            __block unsigned checks = 0;
            Result cancelled = detail::access(selection, @"子目录/A.bin", false, nil, 3, ^{
                return ++checks > 3 ? Status::cancelled : Status::ok;
            });
            assert(cancelled.status == Status::cancelled && !cancelled.bytes);
            assert(picker.starts == picker.stops + 2);
        } @finally {
            assert([fm removeItemAtPath:base error:nil]);
        }
    }
}
