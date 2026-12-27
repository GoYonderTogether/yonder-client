// Test-only synchronous bridge. The host runs one isolated session per process.
#import "MemoryCalendar.h"

// Only the subprocess fixture persists synthetic events. Commit the request
// association alongside the source record before the adapter attempts readback.
@interface ProcessCalendar : MemoryCalendar
@property BOOL loseAfterSave;
@end
@implementation ProcessCalendar
- (NSString *)saveCommand:(NSDictionary *)command {
    NSDictionary *before = self.event;
    NSString *saved = [super saveCommand:command];
    if (!saved) return nil;
    self.unavailable = self.loseAfterSave;
    NSDictionary *link = @{@"eventId": saved, @"revision": self.event[@"revision"],
                           @"previousRevision": before[@"revision"] ?: NSNull.null,
                           @"previousId": before[@"eventId"] ?: NSNull.null};
    NSDictionary *snapshot = @{@"command": command, @"events": @[self.event],
                               @"saved": link, @"saves": @(self.saves)};
    NSData *bytes = [NSJSONSerialization dataWithJSONObject:snapshot options:0 error:nil];
    return [bytes writeToFile:@"source.json" options:NSDataWritingAtomic error:nil] ? saved : nil;
}
@end

extern "C" int fixture_write(const char *input, bool loseReadback, char *output, size_t capacity) {
    @autoreleasepool {
        static ProcessCalendar *calendar = [ProcessCalendar new];
        static YonderIsolatedCalendarWriter *writer =
            [[YonderIsolatedCalendarWriter alloc] initWithCalendarId:@"cal1" store:calendar];
        calendar.loseAfterSave = loseReadback;
        NSError *error = nil;
        NSString *result = [writer executeJSON:[NSString stringWithUTF8String:input] error:&error];
        if (!result) {
            switch (error.code) {
                case YonderCalendarInvalid:
                case YonderCalendarDenied: return 1;
                case YonderCalendarConflict: return 2;
                default: return 3;
            }
        }
        return [result getCString:output maxLength:capacity encoding:NSUTF8StringEncoding] ? 0 : 3;
    }
}
