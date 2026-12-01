#import "../../apps/desktop/apple/AppleWriteConfirm.h"
#import <Contacts/Contacts.h>
#import <EventKit/EventKit.h>

extern "C" void yonder_apple_contacts_execute(bool, const char *, void *, YonderAppleReply);
extern "C" void yonder_apple_reminders_execute(bool, const char *, void *, YonderAppleReply);
extern "C" void yonder_apple_contacts_write(const char *, const char *, void *, YonderAppleWriteAllowed, YonderAppleReply);
extern "C" void yonder_apple_reminders_write(const char *, const char *, void *, YonderAppleWriteAllowed, YonderAppleReply);

#ifndef YONDER_APPLE_ACTION_UI_FIXTURE
static BOOL acceptNext = NO;
static NSString *previewText;
void YonderConfirmWrite(NSString *title, NSString *preview, void (^complete)(BOOL)) {
    previewText = preview;
    complete(acceptNext);
}
#endif

struct Result {
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    NSDictionary *value;
};

static void capture(void *context, int32_t status, const void *bytes, size_t length) {
    Result *result = (Result *)context;
    NSDictionary *payload = status == AppleOK ?
        [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:bytes length:length] options:0 error:nil] : nil;
    result->value = @{@"status": @(status), @"payload": payload ?: NSNull.null};
    dispatch_semaphore_signal(result->done);
}

static NSString *arguments(NSDictionary *args) {
    return [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:args options:0 error:nil]
                                encoding:NSUTF8StringEncoding];
}

static NSDictionary *read(bool reminders, NSString *identifier) {
    Result result;
    auto call = reminders ? yonder_apple_reminders_execute : yonder_apple_contacts_execute;
    call(true, arguments(@{@"id": identifier}).UTF8String, &result, capture);
    dispatch_semaphore_wait(result.done, DISPATCH_TIME_FOREVER);
    return result.value;
}

static NSDictionary *write(bool reminders, NSString *operation, NSDictionary *args, bool confirm) {
    Result result;
    auto call = reminders ? yonder_apple_reminders_write : yonder_apple_contacts_write;
#ifndef YONDER_APPLE_ACTION_UI_FIXTURE
    acceptNext = confirm;
    previewText = nil;
#else
    // Let the preceding native alert finish dismissing before this test requests the next one.
    [NSThread sleepForTimeInterval:0.5];
#endif
    call(operation.UTF8String, arguments(args).UTF8String, &result, [](void *) { return true; }, capture);
    dispatch_semaphore_wait(result.done, DISPATCH_TIME_FOREVER);
    return result.value;
}

static NSDictionary *checkContacts(NSString *token) {
    NSDictionary *args = @{@"givenName": token, @"familyName": @"Orchard", @"organization": @"Starter",
        @"phone": @"+15550101011", @"email": @"actions@example.test"};
    NSDictionary *denied = write(false, @"apple_contacts_create", args, false);
#ifndef YONDER_APPLE_ACTION_UI_FIXTURE
    BOOL displayed = [previewText containsString:token] && [previewText containsString:args[@"phone"]];
#else
    BOOL displayed = YES; // The XCTest verifies preview content on both production alerts.
#endif
    NSDictionary *creation = write(false, @"apple_contacts_create", args, true);
    if ([creation[@"status"] intValue] != AppleOK) return @{@"create": creation[@"status"]};
    NSString *identifier = creation[@"payload"][@"contact"][@"id"];
    NSDictionary *detail = read(false, identifier);
    if ([detail[@"status"] intValue] != AppleOK) return @{@"read": detail[@"status"]};
    NSString *version = detail[@"payload"][@"contact"][@"version"];
    NSDictionary *patch = @{@"id": identifier, @"expectedHash": version, @"organization": @"Updated Orchard"};
    NSDictionary *updated = write(false, @"apple_contacts_update", patch, true);
    NSDictionary *stale = write(false, @"apple_contacts_update", patch, true);
    detail = read(false, identifier);
    if ([detail[@"status"] intValue] != AppleOK) return @{@"readAfterUpdate": detail[@"status"]};
    NSDictionary *label = write(false, @"apple_contacts_label", @{@"id": identifier,
        @"expectedHash": detail[@"payload"][@"contact"][@"version"], @"phone": args[@"phone"], @"label": @"Orchard desk"}, true);
    CNContactStore *store = [CNContactStore new];
    CNContact *current = [store unifiedContactWithIdentifier:identifier keysToFetch:@[CNContactPhoneNumbersKey] error:nil];
    BOOL labelMatches = [current.phoneNumbers.firstObject.label isEqualToString:@"Orchard desk"];
    CNSaveRequest *cleanup = [CNSaveRequest new];
    [cleanup deleteContact:[current mutableCopy]];
    BOOL cleaned = [store executeSaveRequest:cleanup error:nil];
    return @{@"denied": denied[@"status"], @"preview": @(displayed), @"update": updated[@"status"], @"stale": stale[@"status"],
        @"label": label[@"status"], @"labelMatches": @(labelMatches), @"cleaned": @(cleaned)};
}

static NSDictionary *checkReminders(NSString *token) {
    EKEventStore *store = [EKEventStore new];
    EKCalendar *fixtureCalendar = nil;
    if (!store.defaultCalendarForNewReminders) {
        for (EKSource *source in store.sources) {
            if (source.sourceType != EKSourceTypeLocal) continue;
            fixtureCalendar = [EKCalendar calendarForEntityType:EKEntityTypeReminder eventStore:store];
            fixtureCalendar.source = source;
            fixtureCalendar.title = @"Yonder QA";
            if (![store saveCalendar:fixtureCalendar commit:YES error:nil]) fixtureCalendar = nil;
            break;
        }
    }
    NSDate *due = [NSDate dateWithTimeIntervalSinceNow:7 * 86400];
    NSString *dueAt = [[NSISO8601DateFormatter new] stringFromDate:due];
    NSDictionary *draft = @{@"title": token, @"dueAt": dueAt};
    NSDictionary *declined = write(true, @"apple_reminders_create", draft, false);
    NSDictionary *creation = write(true, @"apple_reminders_create", draft, true);
    if ([creation[@"status"] intValue] != AppleOK) return @{@"create": creation[@"status"], @"default": @(store.defaultCalendarForNewReminders != nil)};
    NSDictionary *item = creation[@"payload"][@"reminder"];
    NSString *identifier = item[@"id"];
    NSDictionary *detail = read(true, identifier);
    if ([detail[@"status"] intValue] != AppleOK) return @{@"read": detail[@"status"]};
    NSDictionary *updated = write(true, @"apple_reminders_update", @{@"id": identifier,
        @"expectedHash": detail[@"payload"][@"reminder"][@"version"], @"completed": @YES }, true);
    EKEventStore *fresh = [EKEventStore new];
    EKReminder *reminder = (EKReminder *)[fresh calendarItemWithIdentifier:identifier];
    BOOL complete = reminder.completed;
    BOOL cleaned = [fresh removeReminder:reminder commit:YES error:nil];
    if (fixtureCalendar) {
        EKCalendar *calendar = [fresh calendarWithIdentifier:fixtureCalendar.calendarIdentifier];
        cleaned = [fresh removeCalendar:calendar commit:YES error:nil] && cleaned;
    }
    return @{@"denied": declined[@"status"], @"due": @([item[@"dueAt"] isEqual:dueAt]), @"update": updated[@"status"], @"completed": @(complete), @"cleaned": @(cleaned)};
}

NSDictionary *YonderRunActionFixture() {
    NSString *token = [@"YonderFixture" stringByAppendingString:[NSUUID.UUID.UUIDString substringToIndex:8]];
    return @{@"contacts": checkContacts(token), @"reminders": checkReminders(token)};
}
