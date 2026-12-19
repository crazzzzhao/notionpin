#import "toast.h"
#import "symbol.h"
#import "tab_lens.h"
#import <QuartzCore/QuartzCore.h>

@implementation NopinToast {
  NSView* _material;
  NSImageView* _icon;
  NSTextField* _label;
  CGFloat _zoom;
}

// The renderer owns the live region and the three-second lifetime. The native
// overlay must allow clicks and scrolling to reach the task underneath.
- (NSView*)hitTest:(NSPoint)point { return nil; }

- (void)positionIn:(NSView*)host {
  CGFloat side = 16 * _zoom, inset = 14 * _zoom, gap = 8 * _zoom;
  CGFloat bottom = 60 * _zoom;  // 48 pt footer plus 12 pt of space.
  CGFloat available = NSWidth(host.bounds) - 2 * side;
  CGFloat maxHeight = NSHeight(host.bounds) - bottom - 56 * _zoom;
  CGFloat chrome = 2 * inset + side + gap;
  self.hidden = available < chrome + 36 * _zoom || maxHeight < 36 * _zoom;
  if (self.hidden) return;

  CGFloat width = MIN(available, chrome + ceil(_label.cell.cellSize.width));
  CGFloat textWidth = width - chrome;
  NSRect limit = NSMakeRect(0, 0, textWidth, CGFLOAT_MAX);
  CGFloat textHeight = ceil([_label.cell cellSizeForBounds:limit].height);
  CGFloat height = MAX(36 * _zoom, textHeight + 16 * _zoom);
  // Let the scrollable renderer fallback handle unusually long error messages.
  if (height > maxHeight && !self.superview) {
    self.hidden = YES;
    return;
  }
  height = MIN(height, maxHeight);
  CGFloat y = host.isFlipped ? NSHeight(host.bounds) - bottom - height : bottom;
  self.frame = NSMakeRect(round(NSMidX(host.bounds) - width / 2), y, width, height);
  _material.frame = self.bounds;
  NopinSetPillRadius(_material, MIN(height / 2, 18 * _zoom));
  if ([_material isKindOfClass:NSVisualEffectView.class]) {
    CGPathRef outline = CGPathCreateWithRoundedRect(self.bounds, 18 * _zoom, 18 * _zoom, nullptr);
    self.layer.shadowPath = outline;
    CGPathRelease(outline);
  }
  _icon.frame = NSMakeRect(inset, round((height - side) / 2), side, side);
  textHeight = MIN(textHeight, height - 16 * _zoom);
  _label.frame = NSMakeRect(inset + side + gap, round((height - textHeight) / 2),
                            textWidth, textHeight);
}

- (void)resizeWithOldSuperviewSize:(NSSize)oldSize {
  [self positionIn:self.superview];
}

- (void)viewDidChangeEffectiveAppearance {
  [super viewDidChangeEffectiveAppearance];
  if ([_material isKindOfClass:NSVisualEffectView.class]) {
    _material.layer.borderColor = NSColor.separatorColor.CGColor;
  }
}

- (BOOL)presentIn:(NSView*)host request:(NSDictionary*)request {
  if (!host || ![request[@"message"] isKindOfClass:NSString.class]) return NO;
  _zoom = [request[@"zoom"] doubleValue];
  if (!(_zoom > 0 && _zoom <= 5)) return NO;
  self.identifier = @"nopin-toast";
  self.wantsLayer = YES;
  _material = NopinNewPillMaterial();
  // The older popover material needs separation from the frosted window.
  if ([_material isKindOfClass:NSVisualEffectView.class]) {
    _material.layer.borderWidth = 0.5;
    _material.layer.borderColor = NSColor.separatorColor.CGColor;
    self.layer.shadowOpacity = 0.14;
    self.layer.shadowRadius = 5;
    self.layer.shadowOffset = CGSizeMake(0, -2);
  }
  BOOL success = [request[@"type"] isEqual:@"success"];
  _icon = [NSImageView imageViewWithImage:NopinSymbol(success ? @"checkmark.circle" : @"xmark.circle", nil)];
  _icon.contentTintColor = success ? NSColor.systemGreenColor : NSColor.systemRedColor;
  _icon.imageScaling = NSImageScaleProportionallyUpOrDown;
  _label = [NSTextField wrappingLabelWithString:request[@"message"]];
  _label.font = [NSFont systemFontOfSize:13 * _zoom weight:NSFontWeightMedium];
  _label.textColor = NSColor.labelColor;
  _label.selectable = NO;
  for (NSView* part in @[_material, _icon, _label]) {
    [part setAccessibilityElement:NO];
    [self addSubview:part];
  }
  [self positionIn:host];
  if (self.hidden) return NO;
  // Above Chromium, so the glass samples the actual scrolling task list.
  [host addSubview:self positioned:NSWindowAbove relativeTo:nil];
  if (!NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
    NSRect target = self.frame;
    self.frame = NSOffsetRect(target, 0, host.isFlipped ? 6 : -6);
    self.alphaValue = 0;
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
      context.duration = 0.18;
      context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
      self.animator.frame = target;
      self.animator.alphaValue = 1;
    }];
  }
  return YES;
}

- (void)dismiss {
  if (NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
    [self removeFromSuperview];
    return;
  }
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = 0.12;
    self.animator.alphaValue = 0;
  } completionHandler:^{ [self removeFromSuperview]; }];
}
@end
