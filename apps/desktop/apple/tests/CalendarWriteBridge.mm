// Test-only synchronous bridge. The host runs one isolated session per process.
#import "MemoryCalendar.h"
#include <cstring>

extern "C" int fixture_write(const char *input, bool loseReadback, char *output, size_t capacity) {
    @autoreleasepool {
        static MemoryCalendar *calendar = [MemoryCalendar new];
        static YonderIsolatedCalendarWriter *writer =
            [[YonderIsolatedCalendarWriter alloc] initWithCalendarId:@"cal1" store:calendar];
        calendar.unavailable = loseReadback;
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
