#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <Intents/Intents.h>

static NSString *const kYonderKeychainService = @"net.yonderbot.app";
static NSString *const kYonderKeychainAccount = @"refresh-token";

static NSString *yonderSharedAccessGroup(void) {
    // Use the first keychain-access-groups entry from the signed entitlements if present;
    // falls back to nil (app-private keychain) in release builds without a shared group.
    NSString *configured = [[NSBundle mainBundle] objectForInfoDictionaryKey:@"YonderSharedKeychainGroup"];
    if ([configured isKindOfClass:[NSString class]] && configured.length > 0) {
        return configured;
    }
    return nil;
}

static NSMutableDictionary *yonderKeychainBaseQuery(void) {
    NSMutableDictionary *query = [@{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: kYonderKeychainService,
        (__bridge id)kSecAttrAccount: kYonderKeychainAccount,
    } mutableCopy];
    NSString *group = yonderSharedAccessGroup();
    if (group != nil) {
        query[(__bridge id)kSecAttrAccessGroup] = group;
    }
    return query;
}

extern "C" char *yonder_ios_keychain_get(void) {
    NSMutableDictionary *query = yonderKeychainBaseQuery();
    query[(__bridge id)kSecReturnData] = @YES;
    query[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;

    CFTypeRef result = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
    if (status != errSecSuccess || result == NULL) {
        if (result != NULL) CFRelease(result);
        return NULL;
    }
    NSData *data = (__bridge_transfer NSData *)result;
    NSString *value = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    if (value == nil || value.length == 0) return NULL;
    return strdup(value.UTF8String);
}

extern "C" bool yonder_ios_keychain_set(const char *value) {
    NSMutableDictionary *query = yonderKeychainBaseQuery();
    SecItemDelete((__bridge CFDictionaryRef)query);
    if (value == NULL || value[0] == '\0') {
        return true;
    }
    NSData *data = [NSData dataWithBytes:value length:strlen(value)];
    query[(__bridge id)kSecValueData] = data;
    query[(__bridge id)kSecAttrAccessible] = (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
    OSStatus status = SecItemAdd((__bridge CFDictionaryRef)query, NULL);
    return status == errSecSuccess;
}

extern "C" void yonder_ios_keychain_free(char *ptr) {
    if (ptr != NULL) free(ptr);
}

@protocol YonderShareDeliveryBridge
+ (void)resumePending;
+ (void)clearPending;
+ (void)donateFor:(NSString *)owner conversation:(NSString *)conversation;
@end

// The share extension never gets the host's refresh-token group. A missing explicit
// group must not silently create a second credential in the default keychain.
static NSDictionary *shareQuery(void) {
    NSBundle *bundle = NSBundle.mainBundle;
    NSString *group = [bundle objectForInfoDictionaryKey:@"YonderShareKeychainGroup"];
    if (![group isKindOfClass:NSString.class] || !group.length || !bundle.bundleIdentifier.length) return nil;
    return @{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrAccessGroup: group,
        (__bridge id)kSecAttrService: [bundle.bundleIdentifier stringByAppendingString:@".share"],
        (__bridge id)kSecAttrAccount: @"destination",
    };
}

static NSDictionary *readDestination(NSDictionary *query) {
    NSMutableDictionary *lookup = [query mutableCopy];
    lookup[(__bridge id)kSecReturnData] = @YES;
    CFTypeRef result = nullptr;
    if (SecItemCopyMatching((__bridge CFDictionaryRef)lookup, &result) != errSecSuccess) return nil;
    NSData *data = CFBridgingRelease(result);
    id value = [NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr];
    return [value isKindOfClass:NSDictionary.class] ? value : nil;
}

static NSString *suggestionID(NSDictionary *destination) {
    return [NSString stringWithFormat:@"%@:%@", destination[@"accountId"], destination[@"conversationId"]];
}

extern "C" bool yonder_ios_share_destination(const char *value) {
    NSDictionary *query = shareQuery();
    if (!query) return false;
    NSDictionary *previous = readDestination(query);
    NSData *data = value ? [NSData dataWithBytes:value length:strlen(value)] : nil;
    id next = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr] : nil;
    Class<YonderShareDeliveryBridge> delivery = (Class<YonderShareDeliveryBridge>)NSClassFromString(@"YonderShareDelivery");
    if (next) {
        if (![next isKindOfClass:NSDictionary.class] || [next count] != 5) return false;
        for (NSString *key in @[@"accountId", @"conversationId", @"botName", @"baseURL", @"accessToken"]) {
            if (![next[key] isKindOfClass:NSString.class] || ![next[key] length]) return false;
        }
    }
    if (!next || (previous && (![suggestionID(previous) isEqual:suggestionID(next)] ||
                               ![previous[@"baseURL"] isEqual:next[@"baseURL"]]))) {
        if (previous) [INInteraction deleteInteractionsWithGroupIdentifier:suggestionID(previous) completion:nil];
        OSStatus status = SecItemDelete((__bridge CFDictionaryRef)query);
        [delivery clearPending];
        if (status != errSecSuccess && status != errSecItemNotFound) return false;
        if (!next) return true;
    }
    NSDictionary *attributes = @{
        (__bridge id)kSecValueData: data,
        (__bridge id)kSecAttrAccessible: (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
    };
    OSStatus status = SecItemUpdate((__bridge CFDictionaryRef)query, (__bridge CFDictionaryRef)attributes);
    if (status == errSecItemNotFound) {
        NSMutableDictionary *entry = [query mutableCopy];
        [entry addEntriesFromDictionary:attributes];
        status = SecItemAdd((__bridge CFDictionaryRef)entry, nullptr);
    }
    if (status != errSecSuccess) SecItemDelete((__bridge CFDictionaryRef)query);
    else [delivery resumePending];
    return status == errSecSuccess;
}

extern "C" void yonder_ios_donate_recipient(const char *owner, const char *conversation) {
    Class<YonderShareDeliveryBridge> delivery = (Class<YonderShareDeliveryBridge>)NSClassFromString(@"YonderShareDelivery");
    [delivery donateFor:[NSString stringWithUTF8String:owner] conversation:[NSString stringWithUTF8String:conversation]];
}
