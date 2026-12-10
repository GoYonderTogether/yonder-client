#import <Foundation/Foundation.h>
#import <Security/Security.h>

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
