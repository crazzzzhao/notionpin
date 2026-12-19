#import "orb.h"
#import <QuartzCore/QuartzCore.h>

// The entire visible button is one AppKit surface. The transparent Electron
// button above it retains pointer capture, keyboard focus and accessibility.
@implementation NopinOrb {
  NSPoint _center;
}

- (BOOL)isFlipped { return YES; }
- (NSView*)hitTest:(NSPoint)point { return nil; }

- (instancetype)initWithFrame:(NSRect)frame artwork:(NSDictionary*)artwork {
  if (!(self = [super initWithFrame:frame])) return nil;
  self.identifier = @"nopin-orb";
  [self setAccessibilityElement:NO];
  self.wantsLayer = YES;
  NSDictionary* glass = artwork[@"glass"];
  NSDictionary* canvas = artwork[@"artwork"];
  _center = NSMakePoint([glass[@"cx"] doubleValue], [glass[@"cy"] doubleValue]);
  CGFloat radius = [glass[@"r"] doubleValue];
  NSRect artworkFrame = NSMakeRect([canvas[@"left"] doubleValue], 0, [canvas[@"width"] doubleValue],
                                   [canvas[@"height"] doubleValue]);
  if (radius <= 0 || NSIsEmptyRect(artworkFrame)) return nil;

  NSView* material = [NSClassFromString(@"NSGlassEffectView") new];
  if ([material respondsToSelector:@selector(setCornerRadius:)]) {
    [material setValue:@0 forKey:@"style"]; // Regular
    [material setValue:@(radius) forKey:@"cornerRadius"];
  } else {
    NSVisualEffectView* frost = [NSVisualEffectView new];
    frost.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    frost.material = NSVisualEffectMaterialPopover;
    frost.state = NSVisualEffectStateActive;
    frost.wantsLayer = YES;
    frost.layer.masksToBounds = YES;
    frost.layer.cornerRadius = radius;
    material = frost;
  }
  material.identifier = @"nopin-orb-material";
  material.frame = NSMakeRect(_center.x - radius, _center.y - radius, radius * 2, radius * 2);
  [self addSubview:material];

  // Put the apple outside the clipped circle. No painted rim over the lens.
  for (NSString* name in @[@"ink", @"nose", @"apple"]) {
    NSData* data = [artwork[name] dataUsingEncoding:NSUTF8StringEncoding];
    NSImage* image = [[NSImage alloc] initWithData:data];
    if (!image.isValid) return nil;
    NSImageView* layer = [NSImageView imageViewWithImage:image];
    layer.identifier = name;
    layer.frame = artworkFrame;
    layer.imageScaling = NSImageScaleAxesIndependently;
    [layer setAccessibilityElement:NO];
    if ([name isEqual:@"ink"]) {
      [image setTemplate:YES];
      layer.contentTintColor = NSColor.labelColor;
    }
    [self addSubview:layer];
  }
  return self;
}

// Transform the common parent so the lens, expression and apple never drift.
- (void)feedback:(NSInteger)state {
  BOOL reduced = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
  CGFloat scale = reduced ? 1 : state == 2 ? 0.96 : state == 1 ? 1.035 : 1;
  CALayer* layer = self.layer;
  CGPoint anchor = layer.anchorPoint;
  CGFloat x = _center.x - anchor.x * NSWidth(self.bounds);
  CGFloat y = _center.y - anchor.y * NSHeight(self.bounds);
  CATransform3D target = CATransform3DMakeTranslation(x*(1-scale), y*(1-scale), 0);
  target = CATransform3DScale(target, scale, scale, 1);
  CABasicAnimation* animation = [CABasicAnimation animationWithKeyPath:@"transform"];
  animation.fromValue = [NSValue valueWithCATransform3D:(layer.presentationLayer ?: layer).transform];
  animation.toValue = [NSValue valueWithCATransform3D:target];
  animation.duration = state == 2 ? 0.09 : 0.16;
  animation.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  layer.transform = target;
  [CATransaction commit];
  if (reduced) [layer removeAnimationForKey:@"orbFeedback"];
  else [layer addAnimation:animation forKey:@"orbFeedback"];
}
@end
