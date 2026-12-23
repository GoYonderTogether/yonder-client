#import "AppleContactFields.h"

extern "C" int32_t yonder_apple_contacts_status() {
    switch ([CNContactStore authorizationStatusForEntityType:CNEntityTypeContacts]) {
        case CNAuthorizationStatusNotDetermined: return AppleUndetermined;
        case CNAuthorizationStatusRestricted: return AppleRestricted;
        case CNAuthorizationStatusDenied: return AppleDenied;
        case CNAuthorizationStatusAuthorized: return AppleGranted;
#if TARGET_OS_IOS
        case CNAuthorizationStatusLimited: return AppleLimited;
#endif
        default: return AppleUnsupported;
    }
}

extern "C" void yonder_apple_contacts_request(void *context, YonderApplePermissionReply reply) {
    dispatch_async(dispatch_get_main_queue(), ^{
        CNContactStore *store = [CNContactStore new];
        [store requestAccessForEntityType:CNEntityTypeContacts completionHandler:^(BOOL, NSError *) {
            (void)store;
            reply(context, yonder_apple_contacts_status());
        }];
    });
}

static NSDictionary *contactDetail(CNContact *contact) {
    NSMutableDictionary *result = [YonderContactSummary(contact) mutableCopy];
    NSMutableArray *phones = [NSMutableArray array];
    NSMutableArray *emails = [NSMutableArray array];
    BOOL truncated = contact.organizationName.length > 200 ||
        [CNContactFormatter stringFromContact:contact style:CNContactFormatterStyleFullName].length > 200;
    for (CNLabeledValue<CNPhoneNumber *> *phone in contact.phoneNumbers) {
        if (phones.count == 20) break;
        if (phone.value.stringValue.length > 200) truncated = YES;
        [phones addObject:YonderText(phone.value.stringValue, 200)];
    }
    for (CNLabeledValue<NSString *> *email in contact.emailAddresses) {
        if (emails.count == 20) break;
        if (email.value.length > 320) truncated = YES;
        [emails addObject:YonderText(email.value, 320)];
    }
    result[@"version"] = YonderContactVersion(contact);
    result[@"phones"] = phones;
    result[@"emails"] = emails;
    result[@"truncated"] = @(truncated || contact.phoneNumbers.count > phones.count || contact.emailAddresses.count > emails.count);
    return result;
}

extern "C" void yonder_apple_contacts_execute(bool read, const char *arguments, void *context, YonderAppleReply reply) {
    @autoreleasepool {
        NSDictionary *args = [NSJSONSerialization JSONObjectWithData:
            [NSData dataWithBytes:arguments length:strlen(arguments)] options:0 error:nil];
        if (![args isKindOfClass:NSDictionary.class]) { reply(context, AppleInvalidInput, nullptr, 0); return; }
        int32_t permission = yonder_apple_contacts_status();
        if (permission != AppleGranted && permission != AppleLimited) {
            reply(context, ApplePermissionDenied, nullptr, 0);
            return;
        }
        CNContactStore *store = [CNContactStore new];
        NSArray *keys = YonderContactKeys(read);
        NSError *error = nil;
        if (read) {
            CNContact *contact = [store unifiedContactWithIdentifier:args[@"id"] keysToFetch:keys error:&error];
            if (!contact) { reply(context, YonderContactError(error), nullptr, 0); return; }
            YonderReplyJSON(context, reply, @{@"kind": @"apple_contacts_read", @"contact": contactDetail(contact)});
            return;
        }
        CNContactFetchRequest *request = [[CNContactFetchRequest alloc] initWithKeysToFetch:keys];
        request.sortOrder = CNContactSortOrderFamilyName;
        if (args[@"query"]) request.predicate = [CNContact predicateForContactsMatchingName:args[@"query"]];
        NSMutableArray *contacts = [NSMutableArray array];
        __block NSUInteger skip = [args[@"offset"] unsignedIntegerValue];
        NSUInteger limit = YonderListLimit(args);
        __block bool more = false;
        BOOL success = [store enumerateContactsWithFetchRequest:request error:&error usingBlock:^(CNContact *contact, BOOL *stop) {
            if (skip > 0) { skip--; return; }
            if (contacts.count == limit) { more = true; *stop = YES; return; }
            [contacts addObject:YonderContactSummary(contact)];
        }];
        if (!success) { reply(context, YonderContactError(error), nullptr, 0); return; }
        YonderReplyJSON(context, reply, @{@"kind": @"apple_contacts_list", @"contacts": contacts, @"more": @(more)});
    }
}
