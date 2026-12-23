// Standalone macOS check. Never opens a Contacts or EventKit store.
#import "../AppleContacts.mm"
#import "../AppleReminders.mm"
#include <cassert>

@interface ReminderDatesFixture : NSObject
@property(copy) NSDateComponents *startDateComponents;
@property(copy) NSDateComponents *dueDateComponents;
@end
@implementation ReminderDatesFixture
@end

int main() {
    @autoreleasepool {
        CNMutableContact *person = [CNMutableContact new];
        person.givenName = @"Example";
        NSString *address = [@"a" stringByPaddingToLength:320 withString:@"b" startingAtIndex:0];
        person.emailAddresses = @[[CNLabeledValue labeledValueWithLabel:CNLabelOther value:address]];
        assert(![contactDetail(person)[@"truncated"] boolValue]);
        person.emailAddresses = @[[CNLabeledValue labeledValueWithLabel:CNLabelOther
            value:[address stringByAppendingString:@"x"]]];
        NSDictionary *detail = contactDetail(person);
        assert([detail[@"emails"][0] isEqual:address]);
        assert([detail[@"truncated"] boolValue]);
        person.emailAddresses = @[];
        person.organizationName = [address substringToIndex:201];
        assert([contactDetail(person)[@"truncated"] boolValue]);
        person.organizationName = @"Example";
        NSMutableArray *emails = [NSMutableArray array];
        for (int index = 0; index < 21; ++index) {
            [emails addObject:[CNLabeledValue labeledValueWithLabel:CNLabelOther
                value:[NSString stringWithFormat:@"test%d@example.com", index]]];
        }
        person.emailAddresses = emails;
        detail = contactDetail(person);
        assert([detail[@"emails"] count] == 20 && [detail[@"truncated"] boolValue]);

        ReminderDatesFixture *fixture = [ReminderDatesFixture new];
        EKReminder *item = (EKReminder *)fixture;
        NSDateComponents *late = [NSDateComponents new];
        late.year = 2030;
        late.month = 4;
        late.day = 12;
        NSDateComponents *early = [late copy];
        early.day = 10;
        setReminderDates(item, late);
        assert([fixture.startDateComponents isEqual:late]);
        setReminderDates(item, early);
        assert([fixture.startDateComponents isEqual:early]);
        assert([fixture.dueDateComponents isEqual:early]);

        NSDateComponents *custom = [early copy];
        custom.day = 8;
        fixture.startDateComponents = custom;
        setReminderDates(item, late);
        assert([fixture.startDateComponents isEqual:custom]);
        assert([fixture.dueDateComponents isEqual:late]);
    }
}
