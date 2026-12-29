#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

// Real Apple iOS 26+ Liquid Glass tab bar overlay floating above Tauri's WKWebView.
// Supports three native modes selectable per build / runtime:
//   - "native-tabbar"  : Apple's official UITabBar (automatic iOS 26 Liquid Glass capsule & lens)
//   - "native-regular" : UIGlassContainerEffect + UIGlassEffectStyleRegular (interactive) + 120Hz scrubbing glass lens
//   - "native-clear"   : UIGlassContainerEffect + UIGlassEffectStyleClear   (interactive) + ultra-transparent optical glass

static NSString *yonderSymbolName(NSString *tabId, BOOL selected) {
    if ([tabId isEqualToString:@"ai"]) return selected ? @"bubble.left.fill" : @"bubble.left";
    if ([tabId isEqualToString:@"memory"]) return selected ? @"book.closed.fill" : @"book.closed";
    if ([tabId isEqualToString:@"ideas"]) return selected ? @"lightbulb.fill" : @"lightbulb";
    if ([tabId isEqualToString:@"tasks"]) return selected ? @"bell.fill" : @"bell";
    if ([tabId isEqualToString:@"people"]) return selected ? @"person.2.fill" : @"person.2";
    return @"circle";
}

@interface YonderLiquidGlassTabHost : NSObject <UITabBarDelegate>
@property(nonatomic, weak) WKWebView *webView;
@property(nonatomic, copy) NSString *mode;
@property(nonatomic, copy) NSArray<NSDictionary *> *items;
@property(nonatomic, strong) UITabBar *nativeTabBar;
@property(nonatomic, strong) UIVisualEffectView *glassContainer;
@property(nonatomic, strong) UIVisualEffectView *glassPill;
@property(nonatomic, strong) UIVisualEffectView *glassLens;
@property(nonatomic, strong) NSMutableArray<UIButton *> *buttons;
@property(nonatomic, strong) UISelectionFeedbackGenerator *haptics;
@property(nonatomic) NSInteger activeIndex;
@property(nonatomic) NSInteger dragIndex;
@property(nonatomic) BOOL dragging;
@property(nonatomic) BOOL visible;
@property(nonatomic) UIUserInterfaceStyle interfaceStyle;
@end

@implementation YonderLiquidGlassTabHost

- (instancetype)initWithWebView:(WKWebView *)webView {
    if ((self = [super init])) {
        _webView = webView;
        _buttons = [NSMutableArray array];
        _haptics = [[UISelectionFeedbackGenerator alloc] init];
        _activeIndex = 0;
        _dragIndex = -1;
        _visible = NO;
        _interfaceStyle = UIUserInterfaceStyleUnspecified;
    }
    return self;
}

- (void)dispatchSelectTabId:(NSString *)tabId {
    WKWebView *view = self.webView;
    if (view == nil || tabId.length == 0) return;
    NSData *json = [NSJSONSerialization dataWithJSONObject:@{@"id": tabId} options:0 error:nil];
    if (json == nil) return;
    NSString *payload = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    NSString *script = [NSString stringWithFormat:@"window.dispatchEvent(new CustomEvent('yonder-native-tab',{detail:%@}));", payload];
    [view evaluateJavaScript:script completionHandler:nil];
}

- (void)teardownViews {
    [self.nativeTabBar removeFromSuperview];
    self.nativeTabBar = nil;
    [self.glassContainer removeFromSuperview];
    self.glassContainer = nil;
    self.glassPill = nil;
    self.glassLens = nil;
    [self.buttons removeAllObjects];
}

- (void)syncPayload:(NSDictionary *)payload {
    WKWebView *view = self.webView;
    UIView *host = view.superview;
    if (view == nil || host == nil) {
        __weak typeof(self) weakSelf = self;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(80 * NSEC_PER_MSEC)), dispatch_get_main_queue(), ^{
          [weakSelf syncPayload:payload];
        });
        return;
    }

    NSString *nextMode = [payload[@"mode"] isKindOfClass:[NSString class]] ? payload[@"mode"] : @"";
    BOOL nextVisible = [payload[@"visible"] boolValue];
    NSString *theme = [payload[@"theme"] isKindOfClass:[NSString class]] ? payload[@"theme"] : @"";
    if ([theme isEqualToString:@"dark"]) self.interfaceStyle = UIUserInterfaceStyleDark;
    else if ([theme isEqualToString:@"light"]) self.interfaceStyle = UIUserInterfaceStyleLight;
    else self.interfaceStyle = UIUserInterfaceStyleUnspecified;

    NSArray<NSDictionary *> *nextItems = [payload[@"items"] isKindOfClass:[NSArray class]] ? payload[@"items"] : @[];

    if (![self.mode isEqualToString:nextMode]) {
        [self teardownViews];
        self.mode = nextMode;
    }
    self.items = nextItems;
    self.visible = nextVisible && nextItems.count > 0;

    if (!self.visible || nextMode.length == 0) {
        [self updateVisibility:NO];
        return;
    }

    if ([nextMode isEqualToString:@"native-tabbar"]) {
        [self syncNativeUITabBarInHost:host];
    } else {
        BOOL clearStyle = [nextMode isEqualToString:@"native-clear"];
        [self syncCustomGlassPillInHost:host clearStyle:clearStyle];
    }
    [self updateVisibility:YES];
}

- (void)updateVisibility:(BOOL)show {
    UIView *activeView = self.nativeTabBar ?: self.glassContainer;
    if (activeView == nil) return;
    if (show) {
        activeView.hidden = NO;
        [UIView animateWithDuration:0.22
                              delay:0
                            options:UIViewAnimationOptionCurveEaseOut | UIViewAnimationOptionBeginFromCurrentState
                         animations:^{
                           activeView.alpha = 1.0;
                           activeView.transform = CGAffineTransformIdentity;
                         }
                         completion:nil];
    } else {
        [UIView animateWithDuration:0.18
                              delay:0
                            options:UIViewAnimationOptionCurveEaseIn | UIViewAnimationOptionBeginFromCurrentState
                         animations:^{
                           activeView.alpha = 0.0;
                           activeView.transform = CGAffineTransformMakeTranslation(0, 18);
                         }
                         completion:^(BOOL finished) {
                           if (finished && !self.visible) activeView.hidden = YES;
                         }];
    }
}

#pragma mark - Mode 1: Apple Official iOS 26 UITabBar

- (void)syncNativeUITabBarInHost:(UIView *)host {
    if (self.nativeTabBar == nil) {
        UITabBar *bar = [[UITabBar alloc] initWithFrame:CGRectZero];
        bar.delegate = self;
        bar.tintColor = UIColor.labelColor;
        bar.unselectedItemTintColor = UIColor.secondaryLabelColor;
        bar.translatesAutoresizingMaskIntoConstraints = NO;
        bar.alpha = 0.0;
        bar.hidden = YES;
        [host addSubview:bar];
        [NSLayoutConstraint activateConstraints:@[
            [bar.leadingAnchor constraintEqualToAnchor:host.leadingAnchor],
            [bar.trailingAnchor constraintEqualToAnchor:host.trailingAnchor],
            [bar.bottomAnchor constraintEqualToAnchor:host.bottomAnchor],
        ]];
        self.nativeTabBar = bar;
    }
    self.nativeTabBar.overrideUserInterfaceStyle = self.interfaceStyle;

    NSMutableArray<UITabBarItem *> *tabItems = [NSMutableArray arrayWithCapacity:self.items.count];
    UITabBarItem *selectedItem = nil;
    for (NSUInteger i = 0; i < self.items.count; i++) {
        NSDictionary *entry = self.items[i];
        NSString *tabId = [entry[@"id"] isKindOfClass:[NSString class]] ? entry[@"id"] : @"";
        NSString *label = [entry[@"label"] isKindOfClass:[NSString class]] ? entry[@"label"] : @"";
        BOOL active = [entry[@"active"] boolValue];
        NSString *badge = [entry[@"badge"] isKindOfClass:[NSString class]] ? entry[@"badge"] : nil;

        UIImage *img = [UIImage systemImageNamed:yonderSymbolName(tabId, NO)];
        UIImage *selImg = [UIImage systemImageNamed:yonderSymbolName(tabId, YES)];
        UITabBarItem *item = [[UITabBarItem alloc] initWithTitle:label image:img selectedImage:selImg];
        item.tag = (NSInteger)i;
        item.badgeValue = badge.length > 0 ? badge : nil;
        [tabItems addObject:item];
        if (active) {
            selectedItem = item;
            self.activeIndex = (NSInteger)i;
        }
    }
    self.nativeTabBar.items = tabItems;
    if (selectedItem != nil) {
        self.nativeTabBar.selectedItem = selectedItem;
    }
}

- (void)tabBar:(UITabBar *)tabBar didSelectItem:(UITabBarItem *)item {
    NSInteger idx = item.tag;
    if (idx < 0 || idx >= (NSInteger)self.items.count) return;
    NSString *tabId = self.items[(NSUInteger)idx][@"id"];
    if ([tabId isKindOfClass:[NSString class]]) {
        [self dispatchSelectTabId:tabId];
    }
}

#pragma mark - Mode 2 & 3: Apple Official iOS 26 UIGlassEffect (Regular / Clear) + Interactive Scrubbing Lens

- (void)syncCustomGlassPillInHost:(UIView *)host clearStyle:(BOOL)clearStyle {
    if (self.glassContainer == nil) {
        if (@available(iOS 26.0, *)) {
            UIGlassContainerEffect *containerEffect = [[UIGlassContainerEffect alloc] init];
            containerEffect.spacing = 12.0;
            self.glassContainer = [[UIVisualEffectView alloc] initWithEffect:containerEffect];

            UIGlassEffect *pillEffect = [UIGlassEffect
                effectWithStyle:(clearStyle ? UIGlassEffectStyleClear : UIGlassEffectStyleRegular)];
            pillEffect.interactive = YES;
            self.glassPill = [[UIVisualEffectView alloc] initWithEffect:pillEffect];

            UIGlassEffect *lensEffect = [UIGlassEffect
                effectWithStyle:(clearStyle ? UIGlassEffectStyleRegular : UIGlassEffectStyleClear)];
            lensEffect.interactive = YES;
            lensEffect.tintColor = [UIColor.labelColor colorWithAlphaComponent:0.08];
            self.glassLens = [[UIVisualEffectView alloc] initWithEffect:lensEffect];
        } else {
            self.glassContainer = [[UIVisualEffectView alloc] initWithEffect:nil];
            self.glassPill = [[UIVisualEffectView alloc]
                initWithEffect:[UIBlurEffect effectWithStyle:UIBlurEffectStyleSystemChromeMaterial]];
            self.glassLens = [[UIVisualEffectView alloc]
                initWithEffect:[UIBlurEffect effectWithStyle:UIBlurEffectStyleSystemUltraThinMaterial]];
        }

        self.glassContainer.translatesAutoresizingMaskIntoConstraints = NO;
        self.glassContainer.alpha = 0.0;
        self.glassContainer.hidden = YES;

        self.glassPill.translatesAutoresizingMaskIntoConstraints = NO;
        self.glassPill.clipsToBounds = YES;
        self.glassPill.layer.cornerRadius = 31.0;
        self.glassPill.layer.cornerCurve = kCACornerCurveContinuous;

        self.glassLens.clipsToBounds = YES;
        self.glassLens.layer.cornerRadius = 27.0;
        self.glassLens.layer.cornerCurve = kCACornerCurveContinuous;
        self.glassLens.userInteractionEnabled = NO;

        [self.glassPill.contentView addSubview:self.glassLens];
        [self.glassContainer.contentView addSubview:self.glassPill];
        [host addSubview:self.glassContainer];

        NSLayoutConstraint *preferredWidth = [self.glassContainer.widthAnchor constraintEqualToAnchor:host.widthAnchor
                                                                                              constant:-32.0];
        preferredWidth.priority = UILayoutPriorityDefaultHigh;
        [NSLayoutConstraint activateConstraints:@[
            [self.glassContainer.centerXAnchor constraintEqualToAnchor:host.centerXAnchor],
            [self.glassContainer.leadingAnchor constraintGreaterThanOrEqualToAnchor:host.leadingAnchor constant:16],
            [self.glassContainer.trailingAnchor constraintLessThanOrEqualToAnchor:host.trailingAnchor constant:-16],
            [self.glassContainer.widthAnchor constraintLessThanOrEqualToConstant:400],
            preferredWidth,
            [self.glassContainer.bottomAnchor constraintEqualToAnchor:host.safeAreaLayoutGuide.bottomAnchor constant:-6],
            [self.glassContainer.heightAnchor constraintEqualToConstant:62],

            [self.glassPill.leadingAnchor constraintEqualToAnchor:self.glassContainer.contentView.leadingAnchor],
            [self.glassPill.trailingAnchor constraintEqualToAnchor:self.glassContainer.contentView.trailingAnchor],
            [self.glassPill.topAnchor constraintEqualToAnchor:self.glassContainer.contentView.topAnchor],
            [self.glassPill.bottomAnchor constraintEqualToAnchor:self.glassContainer.contentView.bottomAnchor],
        ]];

        UIPanGestureRecognizer *pan = [[UIPanGestureRecognizer alloc] initWithTarget:self action:@selector(handlePan:)];
        [self.glassPill addGestureRecognizer:pan];
    }

    self.glassContainer.overrideUserInterfaceStyle = self.interfaceStyle;
    self.glassPill.overrideUserInterfaceStyle = self.interfaceStyle;

    // Rebuild buttons if count changed
    if (self.buttons.count != self.items.count) {
        for (UIButton *btn in self.buttons) [btn removeFromSuperview];
        [self.buttons removeAllObjects];
        for (NSUInteger i = 0; i < self.items.count; i++) {
            UIButton *btn = [UIButton buttonWithType:UIButtonTypeSystem];
            btn.tag = (NSInteger)i;
            [btn addTarget:self action:@selector(handleTap:) forControlEvents:UIControlEventTouchUpInside];
            [self.glassPill.contentView addSubview:btn];
            [self.buttons addObject:btn];
        }
    }

    NSInteger nextActive = self.activeIndex;
    for (NSUInteger i = 0; i < self.items.count; i++) {
        NSDictionary *entry = self.items[i];
        NSString *tabId = [entry[@"id"] isKindOfClass:[NSString class]] ? entry[@"id"] : @"";
        NSString *label = [entry[@"label"] isKindOfClass:[NSString class]] ? entry[@"label"] : @"";
        BOOL active = [entry[@"active"] boolValue];
        if (active) nextActive = (NSInteger)i;

        UIButton *btn = self.buttons[i];
        UIButtonConfiguration *cfg = [UIButtonConfiguration plainButtonConfiguration];
        cfg.imagePlacement = NSDirectionalRectEdgeTop;
        cfg.imagePadding = 2.0;
        cfg.contentInsets = NSDirectionalEdgeInsetsMake(6, 4, 6, 4);
        UIImageSymbolConfiguration *symCfg =
            [UIImageSymbolConfiguration configurationWithPointSize:19.0
                                                            weight:UIImageSymbolWeightRegular];
        cfg.image = [UIImage systemImageNamed:yonderSymbolName(tabId, active) withConfiguration:symCfg];
        NSMutableDictionary *attrs = [@{
            NSFontAttributeName: [UIFont systemFontOfSize:10.0 weight:(active ? UIFontWeightSemibold : UIFontWeightMedium)]
        } mutableCopy];
        cfg.attributedTitle = [[NSAttributedString alloc] initWithString:label attributes:attrs];
        cfg.baseForegroundColor = active ? UIColor.labelColor : UIColor.secondaryLabelColor;
        btn.configuration = cfg;
    }

    BOOL changed = (nextActive != self.activeIndex);
    self.activeIndex = nextActive;
    [host layoutIfNeeded];
    [self.glassContainer layoutIfNeeded];
    [self layoutCustomButtonsAndLensAnimated:changed && !self.dragging];
}

- (void)layoutCustomButtonsAndLensAnimated:(BOOL)animated {
    if (self.glassPill == nil || self.buttons.count == 0) return;
    CGRect bounds = self.glassPill.contentView.bounds;
    if (bounds.size.width <= 0) return;
    CGFloat pad = 4.0;
    CGFloat innerW = bounds.size.width - pad * 2.0;
    CGFloat innerH = bounds.size.height - pad * 2.0;
    CGFloat cellW = innerW / (CGFloat)self.buttons.count;

    for (NSUInteger i = 0; i < self.buttons.count; i++) {
        self.buttons[i].frame = CGRectMake(pad + cellW * (CGFloat)i, pad, cellW, innerH);
    }

    NSInteger idx = MAX(0, MIN((NSInteger)self.buttons.count - 1, self.activeIndex));
    CGRect target = CGRectMake(pad + cellW * (CGFloat)idx, pad, cellW, innerH);
    void (^apply)(void) = ^{
        self.glassLens.transform = CGAffineTransformIdentity;
        self.glassLens.frame = target;
    };
    if (animated) {
        [UIView animateWithDuration:0.38
                              delay:0
             usingSpringWithDamping:0.78
              initialSpringVelocity:0.6
                            options:UIViewAnimationOptionBeginFromCurrentState | UIViewAnimationOptionAllowUserInteraction
                         animations:apply
                         completion:nil];
    } else {
        apply();
    }
}

- (void)handleTap:(UIButton *)sender {
    NSInteger idx = sender.tag;
    if (idx < 0 || idx >= (NSInteger)self.items.count) return;
    if (idx != self.activeIndex) {
        [self.haptics selectionChanged];
        self.activeIndex = idx;
        [self layoutCustomButtonsAndLensAnimated:YES];
    }
    NSString *tabId = self.items[(NSUInteger)idx][@"id"];
    if ([tabId isKindOfClass:[NSString class]]) {
        [self dispatchSelectTabId:tabId];
    }
}

- (void)handlePan:(UIPanGestureRecognizer *)pan {
    if (self.glassPill == nil || self.buttons.count == 0) return;
    CGRect bounds = self.glassPill.contentView.bounds;
    CGFloat pad = 4.0;
    CGFloat innerW = bounds.size.width - pad * 2.0;
    CGFloat innerH = bounds.size.height - pad * 2.0;
    CGFloat cellW = innerW / (CGFloat)self.buttons.count;
    CGPoint loc = [pan locationInView:self.glassPill.contentView];

    if (pan.state == UIGestureRecognizerStateBegan) {
        self.dragging = YES;
        self.dragIndex = self.activeIndex;
        [self.haptics prepare];
        [UIView animateWithDuration:0.22
                              delay:0
             usingSpringWithDamping:0.72
              initialSpringVelocity:0.5
                            options:UIViewAnimationOptionBeginFromCurrentState
                         animations:^{
                           self.glassLens.transform = CGAffineTransformMakeScale(1.08, 1.12);
                         }
                         completion:nil];
    } else if (pan.state == UIGestureRecognizerStateChanged) {
        CGFloat rawX = loc.x - cellW * 0.5;
        CGFloat minX = pad;
        CGFloat maxX = bounds.size.width - pad - cellW;
        CGFloat clampedX = rawX < minX ? minX + (rawX - minX) * 0.2
                         : rawX > maxX ? maxX + (rawX - maxX) * 0.2
                                       : rawX;
        self.glassLens.center = CGPointMake(clampedX + cellW * 0.5, pad + innerH * 0.5);

        CGFloat ratio = MAX(0.0, MIN(0.9999, (loc.x - pad) / MAX(1.0, innerW)));
        NSInteger hovered = MIN((NSInteger)self.buttons.count - 1, (NSInteger)floor(ratio * (CGFloat)self.buttons.count));
        if (hovered != self.dragIndex) {
            self.dragIndex = hovered;
            [self.haptics selectionChanged];
        }
    } else {
        self.dragging = NO;
        NSInteger target = (pan.state == UIGestureRecognizerStateEnded && self.dragIndex >= 0) ? self.dragIndex : self.activeIndex;
        self.dragIndex = -1;
        BOOL commit = (pan.state == UIGestureRecognizerStateEnded && target != self.activeIndex);
        self.activeIndex = target;
        [self layoutCustomButtonsAndLensAnimated:YES];
        if (commit && target >= 0 && target < (NSInteger)self.items.count) {
            NSString *tabId = self.items[(NSUInteger)target][@"id"];
            if ([tabId isKindOfClass:[NSString class]]) {
                [self dispatchSelectTabId:tabId];
            }
        }
    }
}

@end

static YonderLiquidGlassTabHost *glassHost;

extern "C" void yonder_ios_glass_attach(void *webview) {
    if (webview == NULL) return;
    WKWebView *wk = (__bridge WKWebView *)webview;
    dispatch_async(dispatch_get_main_queue(), ^{
      if (glassHost == nil) {
          glassHost = [[YonderLiquidGlassTabHost alloc] initWithWebView:wk];
      } else {
          glassHost.webView = wk;
      }
    });
}

extern "C" void yonder_ios_glass_sync_tab_bar(const char *payload_json) {
    if (payload_json == NULL) return;
    NSData *data = [NSData dataWithBytes:payload_json length:strlen(payload_json)];
    NSDictionary *dict = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![dict isKindOfClass:[NSDictionary class]]) return;
    dispatch_async(dispatch_get_main_queue(), ^{
      [glassHost syncPayload:dict];
    });
}
