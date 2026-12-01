#pragma once
#import "AppleResourceBridge.h"
#import <Contacts/Contacts.h>
#import <CommonCrypto/CommonDigest.h>

static NSArray *YonderContactKeys(BOOL details) {
    NSArray *summary = @[[CNContactFormatter descriptorForRequiredKeysForStyle:CNContactFormatterStyleFullName],
                         CNContactIdentifierKey, CNContactOrganizationNameKey];
    if (!details) return summary;
    return [summary arrayByAddingObjectsFromArray:@[CNContactPhoneNumbersKey, CNContactEmailAddressesKey,
        CNContactGivenNameKey, CNContactFamilyNameKey]];
}

static NSDictionary *YonderContactSummary(CNContact *contact) {
    return @{@"id": contact.identifier,
             @"name": YonderText([CNContactFormatter stringFromContact:contact style:CNContactFormatterStyleFullName], 200),
             @"organization": YonderText(contact.organizationName, 200)};
}

static NSString *YonderContactVersion(CNContact *contact) {
    NSMutableArray *phones = [NSMutableArray arrayWithCapacity:contact.phoneNumbers.count];
    NSMutableArray *emails = [NSMutableArray arrayWithCapacity:contact.emailAddresses.count];
    for (CNLabeledValue<CNPhoneNumber *> *entry in contact.phoneNumbers) {
        [phones addObject:@[entry.identifier, entry.label ?: @"", entry.value.stringValue]];
    }
    for (CNLabeledValue<NSString *> *entry in contact.emailAddresses) {
        [emails addObject:@[entry.identifier, entry.label ?: @"", entry.value]];
    }
    NSData *data = [NSJSONSerialization dataWithJSONObject:@[contact.identifier, contact.givenName,
        contact.familyName, contact.organizationName, phones, emails] options:0 error:nil];
    uint8_t hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, hash);
    NSMutableString *hex = [NSMutableString stringWithCapacity:sizeof(hash) * 2];
    for (uint8_t byte : hash) [hex appendFormat:@"%02x", (unsigned)byte];
    return hex;
}

static int32_t YonderContactError(NSError *error) {
    if ([error.domain isEqualToString:CNErrorDomain]) {
        if (error.code == CNErrorCodeAuthorizationDenied) return ApplePermissionDenied;
        if (error.code == CNErrorCodeRecordDoesNotExist) return AppleNotFound;
    }
    return AppleReadFailed;
}
