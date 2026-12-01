#import "AppleContactFields.h"
#import "AppleWriteConfirm.h"

extern "C" int32_t yonder_apple_contacts_status();

static NSDictionary *patchFields(NSDictionary *args) {
    NSMutableDictionary *fields = [NSMutableDictionary dictionary];
    for (NSString *key in @[@"givenName", @"familyName", @"organization"]) {
        if (args[key]) fields[key] = args[key];
    }
    return fields;
}

static void applyFields(CNMutableContact *contact, NSDictionary *fields) {
    if (fields[@"givenName"]) contact.givenName = fields[@"givenName"];
    if (fields[@"familyName"]) contact.familyName = fields[@"familyName"];
    if (fields[@"organization"]) contact.organizationName = fields[@"organization"];
}

static NSUInteger phoneIndex(CNContact *contact, NSString *number) {
    NSUInteger match = NSNotFound;
    for (NSUInteger index = 0; index < contact.phoneNumbers.count; ++index) {
        if (![contact.phoneNumbers[index].value.stringValue isEqualToString:number]) continue;
        if (match != NSNotFound) return NSNotFound;
        match = index;
    }
    return match;
}

extern "C" void yonder_apple_contacts_write(const char *name, const char *arguments, void *context,
        YonderAppleWriteAllowed allowed, YonderAppleReply reply) {
    NSString *operation = [NSString stringWithUTF8String:name];
    NSDictionary *args = [NSJSONSerialization JSONObjectWithData:
        [NSData dataWithBytes:arguments length:strlen(arguments)] options:0 error:nil];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        if (yonder_apple_contacts_status() != AppleGranted || !allowed(context)) {
            reply(context, ApplePermissionDenied, nullptr, 0);
            return;
        }
        BOOL create = [operation isEqual:@"apple_contacts_create"];
        BOOL label = [operation isEqual:@"apple_contacts_label"];
        CNContactStore *store = [CNContactStore new];
        CNContact *before = nil;
        if (!create) {
            NSError *error;
            before = [store unifiedContactWithIdentifier:args[@"id"] keysToFetch:YonderContactKeys(YES) error:&error];
            if (!before) { reply(context, YonderContactError(error), nullptr, 0); return; }
            if (![YonderContactVersion(before) isEqual:args[@"expectedHash"]]) {
                reply(context, AppleConflict, nullptr, 0); return;
            }
            if (label && phoneIndex(before, args[@"phone"]) == NSNotFound) {
                reply(context, AppleNotFound, nullptr, 0); return;
            }
        }
        NSDictionary *fields = patchFields(args);
        BOOL chinese = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
        NSString *title = create ? (chinese ? @"新建联系人" : @"Create contact") :
            (label ? (chinese ? @"修改号码标签" : @"Change phone label") : (chinese ? @"修改联系人" : @"Update contact"));
        NSMutableArray<NSString *> *lines = [NSMutableArray array];
        if (before) [lines addObject:YonderContactSummary(before)[@"name"]];
        NSDictionary *labels = chinese ? @{@"givenName": @"名", @"familyName": @"姓", @"organization": @"单位",
            @"phone": @"号码", @"email": @"邮箱", @"label": @"标签"} :
            @{@"givenName": @"Given name", @"familyName": @"Family name", @"organization": @"Organization",
            @"phone": @"Phone", @"email": @"Email", @"label": @"Label"};
        for (NSString *key in @[@"givenName", @"familyName", @"organization", @"phone", @"email", @"label"]) {
            if (args[key]) [lines addObject:[NSString stringWithFormat:@"%@  %@", labels[key], args[key]]];
        }
        if (!allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
        YonderConfirmWrite(title, [lines componentsJoinedByString:@"\n"], ^(BOOL confirmed) {
            if (!confirmed || !allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
                if (!allowed(context) || yonder_apple_contacts_status() != AppleGranted) {
                    reply(context, ApplePermissionDenied, nullptr, 0); return;
                }
                CNContactStore *fresh = [CNContactStore new];
                CNMutableContact *contact = [CNMutableContact new];
                if (!create) {
                    NSError *error;
                    CNContact *current = [fresh unifiedContactWithIdentifier:args[@"id"] keysToFetch:YonderContactKeys(YES) error:&error];
                    if (!current) { reply(context, YonderContactError(error), nullptr, 0); return; }
                    if (![YonderContactVersion(current) isEqual:args[@"expectedHash"]]) {
                        reply(context, AppleConflict, nullptr, 0); return;
                    }
                    contact = [current mutableCopy];
                }
                applyFields(contact, fields);
                if (create && args[@"phone"]) {
                    contact.phoneNumbers = @[[CNLabeledValue labeledValueWithLabel:CNLabelOther
                        value:[CNPhoneNumber phoneNumberWithStringValue:args[@"phone"]]]];
                }
                if (create && args[@"email"]) {
                    contact.emailAddresses = @[[CNLabeledValue labeledValueWithLabel:CNLabelOther value:args[@"email"]]];
                }
                if (label) {
                    NSUInteger index = phoneIndex(contact, args[@"phone"]);
                    if (index == NSNotFound) { reply(context, AppleNotFound, nullptr, 0); return; }
                    NSMutableArray *numbers = [contact.phoneNumbers mutableCopy];
                    numbers[index] = [contact.phoneNumbers[index] labeledValueBySettingLabel:args[@"label"]];
                    contact.phoneNumbers = numbers;
                }
                CNSaveRequest *save = [CNSaveRequest new];
                if (create) [save addContact:contact toContainerWithIdentifier:nil];
                else [save updateContact:contact];
                NSError *error;
                if (!allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
                if (![fresh executeSaveRequest:save error:&error]) {
                    reply(context, YonderContactError(error), nullptr, 0); return;
                }
                YonderReplyJSON(context, reply, @{@"kind": operation, @"contact": YonderContactSummary(contact)});
            });
        });
    });
}
