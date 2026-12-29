#import <Foundation/Foundation.h>
#import <CFNetwork/CFNetwork.h>

// Only use an explicit system CONNECT listener on this Mac. Never consume a
// PAC script, an environment setting, a password or an application-supplied proxy.
extern "C" uint16_t yonder_provider_proxy_port(const char *target) {
    @autoreleasepool {
        NSURL *url = [NSURL URLWithString:[NSString stringWithUTF8String:target]];
        if (!url || ![url.scheme isEqual:@"https"]) return 0;
        NSDictionary *settings = CFBridgingRelease(CFNetworkCopySystemProxySettings());
        if (![settings[(__bridge id)kCFNetworkProxiesHTTPSEnable] boolValue] ||
            [settings[(__bridge id)kCFNetworkProxiesProxyAutoConfigEnable] boolValue] ||
            [settings[(__bridge id)kCFNetworkProxiesProxyAutoDiscoveryEnable] boolValue]) return 0;
        NSString *host = settings[(__bridge id)kCFNetworkProxiesHTTPSProxy];
        NSNumber *port = settings[(__bridge id)kCFNetworkProxiesHTTPSPort];
        if (![host isEqual:@"127.0.0.1"] || ![port isKindOfClass:NSNumber.class] ||
            port.integerValue < 1 || port.integerValue > UINT16_MAX) return 0;
        NSArray *routes = CFBridgingRelease(CFNetworkCopyProxiesForURL(
            (__bridge CFURLRef)url, (__bridge CFDictionaryRef)settings));
        NSDictionary *first = routes.firstObject;
        if (![first[(__bridge id)kCFProxyTypeKey] isEqual:(__bridge id)kCFProxyTypeHTTPS] ||
            ![first[(__bridge id)kCFProxyHostNameKey] isEqual:host] ||
            ![first[(__bridge id)kCFProxyPortNumberKey] isEqual:port]) return 0;
        return port.unsignedShortValue;
    }
}
