#import "AppleResourceBridge.h"
#import "AppleResourceAttachment.h"
#import "AppleWriteConfirm.h"
#import <EventKit/EventKit.h>

extern "C" int32_t yonder_apple_reminders_status() {
    EKAuthorizationStatus status = [EKEventStore authorizationStatusForEntityType:EKEntityTypeReminder];
    if (@available(macOS 14.0, iOS 17.0, *)) {
        if (status == EKAuthorizationStatusFullAccess) return AppleGranted;
        if (status == EKAuthorizationStatusWriteOnly) return AppleUndetermined;
    }
    switch (status) {
        case EKAuthorizationStatusNotDetermined: return AppleUndetermined;
        case EKAuthorizationStatusRestricted: return AppleRestricted;
        case EKAuthorizationStatusDenied: return AppleDenied;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        case EKAuthorizationStatusAuthorized: return AppleGranted;
#pragma clang diagnostic pop
        default: return AppleUnsupported;
    }
}

extern "C" void yonder_apple_reminders_request(void *context, YonderApplePermissionReply reply) {
    dispatch_async(dispatch_get_main_queue(), ^{
        int32_t status = yonder_apple_reminders_status();
        // Do not short-circuit on AppleDenied: on iOS 17+, enabling Reminders in Settings does not
        // restart the app and authorizationStatusForEntityType: can stay stale until a fresh
        // EKEventStore queries EventKit/TCC again (without re-prompting when truly denied).
        if (status == AppleGranted || status == AppleRestricted) { reply(context, status); return; }
        EKEventStore *store = [EKEventStore new];
        EKEventStoreRequestAccessCompletionHandler completion = ^(BOOL granted, NSError *) {
            (void)store;
            reply(context, granted ? AppleGranted : yonder_apple_reminders_status());
        };
        if (@available(macOS 14.0, iOS 17.0, *)) {
            [store requestFullAccessToRemindersWithCompletion:completion];
        } else {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
            [store requestAccessToEntityType:EKEntityTypeReminder completion:completion];
#pragma clang diagnostic pop
        }
    });
}

static NSDate *reminderDue(EKReminder *reminder) {
    NSDateComponents *due = reminder.dueDateComponents;
    return due ? [(due.calendar ?: YonderLocalCalendar()) dateFromComponents:due] : nil;
}

static NSString *reminderVersion(EKReminder *reminder, NSString *due) {
    NSData *bytes = [NSJSONSerialization dataWithJSONObject:@[reminder.calendarItemIdentifier, reminder.title ?: @"",
        reminder.notes ?: @"", due ?: @"", @(reminder.completed), reminder.calendar.calendarIdentifier ?: @""]
        options:0 error:nil];
    uint8_t hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(bytes.bytes, (CC_LONG)bytes.length, hash);
    return YonderHashHex(hash);
}

static NSDictionary *reminderFields(EKReminder *reminder, bool detail) {
    NSDate *date = reminderDue(reminder);
    NSString *due = date ? [[NSISO8601DateFormatter new] stringFromDate:date] : nil;
    NSMutableDictionary *result = [@{
        @"id": reminder.calendarItemIdentifier,
        @"title": YonderText(reminder.title, 200),
        @"calendar": YonderText(reminder.calendar.title, 200),
        @"dueAt": due ?: NSNull.null,
        @"completed": @(reminder.completed),
    } mutableCopy];
    if (detail) {
        result[@"notes"] = YonderText(reminder.notes, 4000);
        result[@"truncated"] = @(reminder.notes.length > 4000);
        result[@"version"] = reminderVersion(reminder, due);
    }
    return result;
}

static EKReminder *reminderById(EKEventStore *store, NSString *idValue) {
    EKCalendarItem *item = [store calendarItemWithIdentifier:idValue];
    return [item isKindOfClass:EKReminder.class] ? (EKReminder *)item : nil;
}

static NSDictionary *reminderArgs(const char *args) {
    id value = [NSJSONSerialization JSONObjectWithData:
        [NSData dataWithBytes:args length:strlen(args)] options:0 error:nil];
    return [value isKindOfClass:NSDictionary.class] ? value : nil;
}

extern "C" void yonder_apple_reminders_execute(bool read, const char *input, void *context, YonderAppleReply reply) {
    NSDictionary *args = reminderArgs(input);
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        if (!args) { reply(context, AppleInvalidInput, nullptr, 0); return; }
        if (yonder_apple_reminders_status() != AppleGranted) { reply(context, ApplePermissionDenied, nullptr, 0); return; }
        EKEventStore *store = [EKEventStore new];
        if (read) {
            EKReminder *reminder = reminderById(store, args[@"id"]);
            if (!reminder) { reply(context, AppleNotFound, nullptr, 0); return; }
            YonderReplyJSON(context, reply, @{@"kind": @"apple_reminders_read", @"reminder": reminderFields(reminder, true)});
            return;
        }
        NSPredicate *predicate = [store predicateForRemindersInCalendars:nil];
        [store fetchRemindersMatchingPredicate:predicate completion:^(NSArray<EKReminder *> *reminders) {
            (void)store;
            if (!reminders) { reply(context, AppleReadFailed, nullptr, 0); return; }
            NSMutableArray *rows = [NSMutableArray array];
            NSString *query = args[@"query"];
            for (EKReminder *reminder in reminders) {
                if (!query || [reminder.title localizedCaseInsensitiveContainsString:query])
                    [rows addObject:reminderFields(reminder, false)];
            }
            [rows sortUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
                NSString *one = a[@"dueAt"] == NSNull.null ? @"9999" : a[@"dueAt"];
                NSString *two = b[@"dueAt"] == NSNull.null ? @"9999" : b[@"dueAt"];
                NSComparisonResult order = [one compare:two];
                return order == NSOrderedSame ? [a[@"id"] compare:b[@"id"]] : order;
            }];
            NSUInteger offset = MIN(rows.count, [args[@"offset"] unsignedIntegerValue]);
            NSUInteger count = MIN(YonderListLimit(args), rows.count - offset);
            YonderReplyJSON(context, reply, @{@"kind": @"apple_reminders_list",
                @"reminders": [rows subarrayWithRange:NSMakeRange(offset, count)], @"more": @(offset + count < rows.count)});
        }];
    });
}

static bool sameReminder(EKReminder *reminder, NSString *version) {
    return [reminderFields(reminder, true)[@"version"] isEqual:version];
}

extern "C" void yonder_apple_reminders_write(const char *name, const char *input, void *context,
        YonderAppleWriteAllowed allowed, YonderAppleReply reply) {
    NSString *operation = [NSString stringWithUTF8String:name];
    NSDictionary *args = reminderArgs(input);
    BOOL create = [operation isEqualToString:@"apple_reminders_create"];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        if (!args) { reply(context, AppleInvalidInput, nullptr, 0); return; }
        if (!allowed(context) || yonder_apple_reminders_status() != AppleGranted) {
            reply(context, ApplePermissionDenied, nullptr, 0); return;
        }
        EKEventStore *store = [EKEventStore new];
        EKReminder *before = create ? nil : reminderById(store, args[@"id"]);
        if (!create && !before) { reply(context, AppleNotFound, nullptr, 0); return; }
        if (before && !sameReminder(before, args[@"expectedHash"])) { reply(context, AppleConflict, nullptr, 0); return; }
        EKCalendar *target = create ? store.defaultCalendarForNewReminders : before.calendar;
        if (!target.allowsContentModifications) { reply(context, ApplePermissionDenied, nullptr, 0); return; }
        NSDate *due = args[@"dueAt"] ? [[NSISO8601DateFormatter new] dateFromString:args[@"dueAt"]] : nil;
        if (args[@"dueAt"] && !due) { reply(context, AppleInvalidInput, nullptr, 0); return; }
        BOOL chinese = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
        NSMutableArray *preview = [NSMutableArray arrayWithObject:target.title];
        if (before.title.length) [preview addObject:before.title];
        for (NSString *field in @[@"title", @"notes", @"dueAt"]) if (args[field]) [preview addObject:args[field]];
        if (args[@"completed"]) [preview addObject:[args[@"completed"] boolValue] ?
            (chinese ? @"标为完成" : @"Mark complete") : (chinese ? @"标为未完成" : @"Mark incomplete")];
        if (!allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
        NSString *title = create ? (chinese ? @"新建提醒事项" : @"Create reminder") : (chinese ? @"修改提醒事项" : @"Update reminder");
        YonderConfirmWrite(title, [preview componentsJoinedByString:@"\n"], ^(BOOL confirmed) {
            if (!confirmed || !allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
                if (!allowed(context) || yonder_apple_reminders_status() != AppleGranted) {
                    reply(context, ApplePermissionDenied, nullptr, 0); return;
                }
                EKEventStore *fresh = [EKEventStore new];
                EKReminder *item = create ? [EKReminder reminderWithEventStore:fresh] : reminderById(fresh, args[@"id"]);
                if (!item) { reply(context, AppleNotFound, nullptr, 0); return; }
                if (!create && !sameReminder(item, args[@"expectedHash"])) { reply(context, AppleConflict, nullptr, 0); return; }
                if (create) item.calendar = [fresh calendarWithIdentifier:target.calendarIdentifier];
                if (!item.calendar.allowsContentModifications) { reply(context, ApplePermissionDenied, nullptr, 0); return; }
                if (args[@"title"]) item.title = args[@"title"];
                if (args[@"notes"]) item.notes = args[@"notes"];
                if (args[@"completed"]) item.completed = [args[@"completed"] boolValue];
                if (due) {
                    NSCalendar *calendar = YonderLocalCalendar();
                    NSDate *previousDue = reminderDue(item);
                    NSDateComponents *parts = [calendar components:NSCalendarUnitYear | NSCalendarUnitMonth |
                        NSCalendarUnitDay | NSCalendarUnitHour | NSCalendarUnitMinute | NSCalendarUnitSecond |
                        NSCalendarUnitTimeZone fromDate:due];
                    parts.calendar = calendar;
                    if (!item.startDateComponents) item.startDateComponents = parts;
                    item.dueDateComponents = parts;
                    BOOL replaceAlarm = create;
                    for (EKAlarm *alarm in [item.alarms copy]) {
                        if (previousDue && [alarm.absoluteDate isEqualToDate:previousDue]) {
                            [item removeAlarm:alarm];
                            replaceAlarm = YES;
                        }
                    }
                    if (replaceAlarm) [item addAlarm:[EKAlarm alarmWithAbsoluteDate:due]];
                }
                NSError *error;
                if (!allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
                if (![fresh saveReminder:item commit:YES error:&error]) { reply(context, AppleReadFailed, nullptr, 0); return; }
                YonderReplyJSON(context, reply, @{@"kind": operation, @"reminder": reminderFields(item, true)});
            });
        });
    });
}
