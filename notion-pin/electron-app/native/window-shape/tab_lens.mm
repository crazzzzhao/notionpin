#import "tab_lens.h"
#import <QuartzCore/QuartzCore.h>

NSView* NopinNewGlassView(void) {
  NSView* view = [NSClassFromString(@"NSGlassEffectView") new];
  return [view respondsToSelector:@selector(setCornerRadius:)] ? view : nil;
}

NSView* NopinNewPillMaterial(void) {
  NSView* glass = NopinNewGlassView();
  if (glass) return glass;
  NSVisualEffectView* frost = [NSVisualEffectView new];
  frost.material = NSVisualEffectMaterialPopover;
  frost.blendingMode = NSVisualEffectBlendingModeWithinWindow;
  frost.wantsLayer = YES;
  frost.layer.masksToBounds = YES;
  return frost;
}

void NopinSetPillRadius(NSView* material, CGFloat radius) {
  if ([material respondsToSelector:@selector(setCornerRadius:)]) {
    [material setValue:@(radius) forKey:@"cornerRadius"];
  } else {
    material.layer.cornerRadius = radius;
  }
}

@interface NopinTabLens ()
@property(nonatomic, strong) CADisplayLink* link API_AVAILABLE(macos(14.0));
@end

@implementation NopinTabLens {
  NSRect _from, _to;
  CFTimeInterval _start;
  NSTimer* _timer;
}

- (instancetype)init {
  if (!(self = [super init])) return nil;
  _surface = NopinNewPillMaterial();
  [_surface setAccessibilityElement:NO];
  return self;
}

- (void)invalidate {
  if (@available(macOS 14.0, *)) {
    [self.link invalidate];
    self.link = nil;
  }
  [_timer invalidate];
  _timer = nil;
}

- (void)place:(NSRect)rect {
  _surface.frame = rect;
  NopinSetPillRadius(_surface, NSHeight(rect) / 2);
}

- (void)stepAt:(CFTimeInterval)time {
  // The task tabs' 360 ms glide. Lift for 150 ms, then settle over the last
  // 170 ms. Use the current frame as the origin when reversing mid-flight.
  double elapsed = MAX(0., time - _start);
  if (elapsed >= 0.36) {
    [self invalidate];
    [self place:_to];
    return;
  }
  double t = elapsed / 0.36;
  double remaining = (1 - t) * (1 - t) * (1 - t) * (1 + t);
  double rise = MIN(1., elapsed / 0.15);
  double fall = MAX(0., (elapsed - 0.19) / 0.17);
  double lift = (2 - rise) * rise * (1 - fall * fall * (3 - 2 * fall));
  double cx = NSMidX(_to) + (NSMidX(_from) - NSMidX(_to)) * remaining;
  double cy = NSMidY(_to) + (NSMidY(_from) - NSMidY(_to)) * remaining;
  double extra = (NSHeight(_from) - NSHeight(_to)) * (1 - rise) * (1 - rise);
  double h = NSHeight(_to) * (1 + 0.25 * lift) + extra;
  double w = NSWidth(_to) + (NSWidth(_from) - NSWidth(_to)) * remaining + NSHeight(_to) * 0.25 * lift;
  [self place:NSMakeRect(cx - w / 2, cy - h / 2, w, h)];
}

- (void)tick:(CADisplayLink*)link API_AVAILABLE(macos(14.0)) {
  [self stepAt:link.targetTimestamp];
}

- (void)moveTo:(NSRect)rect animate:(BOOL)animate {
  [self invalidate];
  if (!animate || NSIsEmptyRect(_surface.frame) || NSEqualRects(_surface.frame, rect) ||
      NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
    [self place:rect];
    return;
  }
  _from = _surface.frame;
  _to = rect;
  _start = CACurrentMediaTime();
  if (@available(macOS 14.0, *)) {
    self.link = [_surface.superview displayLinkWithTarget:self selector:@selector(tick:)];
    [self.link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
    if (self.link) return;
  }
  // macOS 13 has no NSView display link.
  __weak NopinTabLens* weakSelf = self;
  _timer = [NSTimer timerWithTimeInterval:1.0 / 60 repeats:YES block:^(NSTimer*) {
    [weakSelf stepAt:CACurrentMediaTime()];
  }];
  [NSRunLoop.mainRunLoop addTimer:_timer forMode:NSRunLoopCommonModes];
}
@end
