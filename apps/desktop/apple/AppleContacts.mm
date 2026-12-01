#import "AppleResourceBridge.h"
#import <Contacts/Contacts.h>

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
        [store requestAccessForEntityType:CNEntityTypeContacts completionHandler:^(BOOL granted, NSError *error) {
            reply(context, yonder_apple_contacts_status());
        }];
    });
}

static NSDictionary *summary(CNContact *contact) {
    return @{
        @"id": contact.identifier,
        @"name": YonderText([CNContactFormatter stringFromContact:contact style:CNContactFormatterStyleFullName], 200),
        @"organization": YonderText(contact.organizationName, 200),
    };
}

static int32_t contactError(NSError *error) {
    if ([error.domain isEqualToString:CNErrorDomain]) {
        if (error.code == CNErrorCodeAuthorizationDenied) return ApplePermissionDenied;
        if (error.code == CNErrorCodeRecordDoesNotExist) return AppleNotFound;
    }
    return AppleReadFailed;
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
        NSArray *keys = @[[CNContactFormatter descriptorForRequiredKeysForStyle:CNContactFormatterStyleFullName],
                          CNContactIdentifierKey, CNContactOrganizationNameKey];
        NSError *error = nil;
        if (read) {
            keys = [keys arrayByAddingObjectsFromArray:@[CNContactPhoneNumbersKey, CNContactEmailAddressesKey]];
            CNContact *contact = [store unifiedContactWithIdentifier:args[@"id"] keysToFetch:keys error:&error];
            if (!contact) { reply(context, contactError(error), nullptr, 0); return; }
            NSMutableDictionary *result = [summary(contact) mutableCopy];
            NSMutableArray *phones = [NSMutableArray array];
            NSMutableArray *emails = [NSMutableArray array];
            for (CNLabeledValue<CNPhoneNumber *> *phone in contact.phoneNumbers) {
                if (phones.count == 20) break;
                [phones addObject:YonderText(phone.value.stringValue, 200)];
            }
            for (CNLabeledValue<NSString *> *email in contact.emailAddresses) {
                if (emails.count == 20) break;
                [emails addObject:YonderText(email.value, 320)];
            }
            result[@"phones"] = phones;
            result[@"emails"] = emails;
            result[@"truncated"] = @(contact.phoneNumbers.count > phones.count || contact.emailAddresses.count > emails.count);
            YonderReplyJSON(context, reply, @{@"kind": @"apple_contacts_read", @"contact": result});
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
            [contacts addObject:summary(contact)];
        }];
        if (!success) { reply(context, contactError(error), nullptr, 0); return; }
        YonderReplyJSON(context, reply, @{@"kind": @"apple_contacts_list", @"contacts": contacts, @"more": @(more)});
    }
}
