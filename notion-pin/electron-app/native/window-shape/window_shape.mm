// Clips Nopin's window to an Apple-style continuous-corner outline, and morphs that outline
// between the expanded squircle and the collapsed circle in step with native resizing.
//
// Electron exposes only on/off rounded corners for frameless windows. One nine-slice mask
// image clips the vibrancy glass through the documented NSVisualEffectView.maskImage (the
// same mechanism Electron uses for its own frameless corners). When asked, the same image
// also clips everything in the content view (the web contents) through a layer mask, set on
// the same step, so the two outlines can never disagree. The collapsed window leaves web
// contents unclipped so its artwork can break out of the glass outline.
// The outline geometry comes from JavaScript.

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>
#include <node_api.h>

#include <vector>

namespace {

enum PathOp { kMove = 0, kLine = 1, kCubic = 2, kClose = 3 };

NSVisualEffectView* FindEffectView(NSView* view) {
  if ([view isKindOfClass:[NSVisualEffectView class]]) return (NSVisualEffectView*)view;
  for (NSView* subview in view.subviews) {
    NSVisualEffectView* found = FindEffectView(subview);
    if (found) return found;
  }
  return nil;
}

NSBezierPath* BuildPath(const std::vector<double>& ops) {
  NSBezierPath* path = [NSBezierPath bezierPath];
  size_t i = 0;
  auto take = [&](size_t count) { return i + count <= ops.size(); };
  while (i < ops.size()) {
    int op = static_cast<int>(ops[i++]);
    if (op == kMove && take(2)) {
      [path moveToPoint:NSMakePoint(ops[i], ops[i + 1])];
      i += 2;
    } else if (op == kLine && take(2)) {
      [path lineToPoint:NSMakePoint(ops[i], ops[i + 1])];
      i += 2;
    } else if (op == kCubic && take(6)) {
      [path curveToPoint:NSMakePoint(ops[i + 4], ops[i + 5])
           controlPoint1:NSMakePoint(ops[i], ops[i + 1])
           controlPoint2:NSMakePoint(ops[i + 2], ops[i + 3])];
      i += 6;
    } else if (op == kClose) {
      [path closePath];
    } else {
      return nil;
    }
  }
  return path;
}

bool ReadNumber(napi_env env, napi_value value, double* out) {
  return napi_get_value_double(env, value, out) == napi_ok;
}

napi_value MakeBool(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

bool ReadOps(napi_env env, napi_value value, std::vector<double>* ops) {
  uint32_t length = 0;
  if (napi_get_array_length(env, value, &length) != napi_ok || length == 0) return false;
  ops->resize(length);
  for (uint32_t index = 0; index < length; index++) {
    napi_value element;
    if (napi_get_element(env, value, index, &element) != napi_ok ||
        !ReadNumber(env, element, &(*ops)[index])) {
      return false;
    }
  }
  return true;
}

NSImage* MakeMask(const std::vector<double>& ops, double width, double height,
                  NSEdgeInsets insets) {
  if (width <= 0 || height <= 0 || insets.top < 0 || insets.left < 0 || insets.bottom < 0 ||
      insets.right < 0 || insets.left + insets.right > width ||
      insets.top + insets.bottom > height) {
    return nil;
  }
  NSBezierPath* path = BuildPath(ops);
  if (!path) return nil;
  NSImage* mask = [NSImage imageWithSize:NSMakeSize(width, height)
                                 flipped:YES
                          drawingHandler:^BOOL(NSRect) {
                            [[NSColor blackColor] setFill];
                            [path fill];
                            return YES;
                          }];
  mask.capInsets = insets;
  mask.resizingMode = NSImageResizingModeStretch;
  return mask;
}

bool ReadProperty(napi_env env, napi_value object, const char* name, double* out) {
  napi_value value;
  return napi_get_named_property(env, object, name, &value) == napi_ok &&
         ReadNumber(env, value, out);
}

// Reads {ops, width, height, insets: {top, right, bottom, left}} into a mask image.
NSImage* ReadMask(napi_env env, napi_value object) {
  napi_value opsValue, insetsValue;
  std::vector<double> ops;
  double width = 0, height = 0, top = 0, right = 0, bottom = 0, left = 0;
  if (napi_get_named_property(env, object, "ops", &opsValue) != napi_ok ||
      napi_get_named_property(env, object, "insets", &insetsValue) != napi_ok ||
      !ReadOps(env, opsValue, &ops) || !ReadProperty(env, object, "width", &width) ||
      !ReadProperty(env, object, "height", &height) ||
      !ReadProperty(env, insetsValue, "top", &top) ||
      !ReadProperty(env, insetsValue, "right", &right) ||
      !ReadProperty(env, insetsValue, "bottom", &bottom) ||
      !ReadProperty(env, insetsValue, "left", &left)) {
    return nil;
  }
  return MakeMask(ops, width, height, NSEdgeInsetsMake(top, left, bottom, right));
}

// Strong ease-out, cubic-bezier(0.23, 1, 0.32, 1), solved for y at time x.
double EaseOut(double x) {
  const double x1 = 0.23, y1 = 1, x2 = 0.32, y2 = 1;
  auto bezier = [](double t, double p1, double p2) {
    double u = 1 - t;
    return 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t;
  };
  double lo = 0, hi = 1, t = x;
  for (int i = 0; i < 24; i++) {
    t = (lo + hi) / 2;
    if (bezier(t, x1, x2) < x) lo = t;
    else hi = t;
  }
  return bezier(t, y1, y2);
}

}  // namespace

// Per-window outline state. A morph is a list of masks from the collapsed outline (t = 0)
// to the expanded outline (t = 1); the window's shorter side selects the mask on every
// resize step, so the outline changes with the system's animated frame change.
@interface NopinWindowShape : NSObject
@property(nonatomic, weak) NSWindow* window;
@property(nonatomic, weak) NSView* contentView;
@property(nonatomic, weak) NSVisualEffectView* effectView;
@property(nonatomic, strong) CALayer* contentMask;
@property(nonatomic, strong) NSImage* currentMask;
@property(nonatomic, strong) NSArray<NSImage*>* morphFrames;
@property(nonatomic) double smallSide;
@property(nonatomic) double largeSide;
@property(nonatomic, strong) id resizeObserver;
@property(nonatomic, strong) id closeObserver;
@property(nonatomic, strong) NSTimer* frameTimer;
@property(nonatomic) NSRect frameFrom;
@property(nonatomic) NSRect frameTo;
@property(nonatomic) CFTimeInterval frameStart;
@property(nonatomic) CFTimeInterval frameDuration;
@property(nonatomic, strong) NSView* liquidGlass;
@end

@implementation NopinWindowShape

// Animates the window frame ourselves, one display-synchronised setFrame:display:YES per
// tick, keeping the top-right corner fixed. AppKit's own setFrame:display:animate: lets the
// window surface and its frame drift apart on transparent layer-backed windows, which shows
// as the whole window jumping a few points mid-animation.
- (void)animateFrameTo:(NSRect)target duration:(CFTimeInterval)duration {
  NSWindow* window = self.window;
  if (!window) return;
  [self.frameTimer invalidate];
  self.frameFrom = window.frame;
  self.frameTo = target;
  self.frameStart = CACurrentMediaTime();
  self.frameDuration = MAX(duration, 0.01);
  __weak NopinWindowShape* weakSelf = self;
  self.frameTimer = [NSTimer timerWithTimeInterval:1.0 / 120
                                           repeats:YES
                                             block:^(NSTimer*) {
                                               [weakSelf stepFrame];
                                             }];
  [[NSRunLoop mainRunLoop] addTimer:self.frameTimer forMode:NSRunLoopCommonModes];
  [self stepFrame];
}

- (void)stepFrame {
  NSWindow* window = self.window;
  if (!window) {
    [self.frameTimer invalidate];
    self.frameTimer = nil;
    return;
  }
  double t = MIN(1.0, (CACurrentMediaTime() - self.frameStart) / self.frameDuration);
  double e = EaseOut(t);
  NSRect from = self.frameFrom, to = self.frameTo;
  double width = round(NSWidth(from) + (NSWidth(to) - NSWidth(from)) * e);
  double height = round(NSHeight(from) + (NSHeight(to) - NSHeight(from)) * e);
  // Both ends share the top-right corner (Cocoa: max x, max y).
  NSRect frame = NSMakeRect(NSMaxX(to) - width, NSMaxY(to) - height, width, height);
  if (t >= 1) {
    frame = to;
    [self.frameTimer invalidate];
    self.frameTimer = nil;
  }
  if (!NSEqualRects(frame, window.frame)) [window setFrame:frame display:YES];
}

- (void)applyMask:(NSImage*)mask clipContent:(BOOL)clipContent {
  if (mask != self.currentMask) {
    self.currentMask = mask;
    self.effectView.maskImage = mask;
  }
  NSView* contentView = self.contentView;
  if (!contentView) return;
  if (!clipContent) {
    contentView.layer.mask = nil;
    self.contentMask = nil;
    return;
  }

  // The same nine-slice image clips the web contents through a layer mask.
  contentView.wantsLayer = YES;
  if (!self.contentMask) {
    self.contentMask = [CALayer layer];
    contentView.layer.mask = self.contentMask;
  }
  CGFloat scale = self.window.backingScaleFactor ?: 1;
  NSSize size = mask.size;
  NSEdgeInsets insets = mask.capInsets;
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  self.contentMask.contentsScale = scale;
  self.contentMask.contents = [mask layerContentsForContentsScale:scale];
  // Only symmetric outlines clip content, so the vertical origin of the unit rect is moot.
  self.contentMask.contentsCenter =
      CGRectMake(insets.left / size.width, insets.bottom / size.height, 1 / size.width,
                 1 / size.height);
  self.contentMask.frame = contentView.layer.bounds;
  [CATransaction commit];
}

- (void)windowDidResize {
  NSWindow* window = self.window;
  if (!window) return;
  NSArray<NSImage*>* frames = self.morphFrames;
  if (frames.count > 0) {
    double span = self.largeSide - self.smallSide;
    double side = MIN(window.frame.size.width, window.frame.size.height);
    double t = span > 0 ? (side - self.smallSide) / span : 1;
    t = MIN(MAX(t, 0.0), 1.0);
    // Web contents stay hidden while the frame animates; leave them unclipped meanwhile.
    [self applyMask:frames[(NSUInteger)lround(t * (frames.count - 1))] clipContent:NO];
  }
  if (self.contentMask && self.contentView) {
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    self.contentMask.frame = self.contentView.layer.bounds;
    [CATransaction commit];
  }
  // The window shadow follows the transparent outline.
  [window invalidateShadow];
}

@end

namespace {

const void* kShapeKey = &kShapeKey;

// Finds (or creates) the shape state for the window that owns the native handle.
NopinWindowShape* ShapeFor(napi_env env, napi_value handle) {
  void* handleData = nullptr;
  size_t handleLength = 0;
  if (napi_get_buffer_info(env, handle, &handleData, &handleLength) != napi_ok ||
      handleLength < sizeof(void*)) {
    return nil;
  }
  NSView* contentView = (__bridge NSView*)(*reinterpret_cast<void**>(handleData));
  NSWindow* window = contentView.window;
  if (!window) return nil;

  NopinWindowShape* shape = objc_getAssociatedObject(window, kShapeKey);
  if (shape) return shape;
  NSVisualEffectView* effectView = FindEffectView(contentView.superview ?: contentView);
  if (!effectView) return nil;

  shape = [NopinWindowShape new];
  shape.window = window;
  shape.contentView = contentView;
  shape.effectView = effectView;
  __weak NopinWindowShape* weakShape = shape;
  NSNotificationCenter* center = [NSNotificationCenter defaultCenter];
  shape.resizeObserver = [center addObserverForName:NSWindowDidResizeNotification
                                             object:window
                                              queue:[NSOperationQueue mainQueue]
                                         usingBlock:^(NSNotification*) {
                                           [weakShape windowDidResize];
                                         }];
  shape.closeObserver = [center addObserverForName:NSWindowWillCloseNotification
                                            object:window
                                             queue:[NSOperationQueue mainQueue]
                                        usingBlock:^(NSNotification*) {
                                          NopinWindowShape* strongShape = weakShape;
                                          if (!strongShape) return;
                                          NSNotificationCenter* current =
                                              [NSNotificationCenter defaultCenter];
                                          [current removeObserver:strongShape.resizeObserver];
                                          [current removeObserver:strongShape.closeObserver];
                                          strongShape.resizeObserver = nil;
                                          strongShape.closeObserver = nil;
                                        }];
  objc_setAssociatedObject(window, kShapeKey, shape, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  return shape;
}

// applyMask(nativeWindowHandle: Buffer, mask: {ops, width, height, insets}, clipContent: bool)
// Sets one fixed outline and ends any morph in progress.
napi_value ApplyMask(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 3) {
    return MakeBool(env, false);
  }
  NopinWindowShape* shape = ShapeFor(env, args[0]);
  bool clipContent = false;
  if (!shape || napi_get_value_bool(env, args[2], &clipContent) != napi_ok) {
    return MakeBool(env, false);
  }
  NSImage* mask = ReadMask(env, args[1]);
  if (!mask) return MakeBool(env, false);
  shape.morphFrames = nil;
  [shape applyMask:mask clipContent:clipContent];
  [shape windowDidResize];
  return MakeBool(env, true);
}

// morphMask(handle: Buffer, frames: {ops, width, height, insets}[], smallSide, largeSide)
// Frames run from the collapsed outline (window side = smallSide) to the expanded outline
// (window side = largeSide).
napi_value MorphMask(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 4) {
    return MakeBool(env, false);
  }
  NopinWindowShape* shape = ShapeFor(env, args[0]);
  double smallSide = 0, largeSide = 0;
  uint32_t count = 0;
  if (!shape || napi_get_array_length(env, args[1], &count) != napi_ok || count < 2 ||
      !ReadNumber(env, args[2], &smallSide) || !ReadNumber(env, args[3], &largeSide) ||
      smallSide <= 0 || largeSide < smallSide) {
    return MakeBool(env, false);
  }
  NSMutableArray<NSImage*>* frames = [NSMutableArray arrayWithCapacity:count];
  for (uint32_t index = 0; index < count; index++) {
    napi_value element;
    if (napi_get_element(env, args[1], index, &element) != napi_ok) return MakeBool(env, false);
    NSImage* mask = ReadMask(env, element);
    if (!mask) return MakeBool(env, false);
    [frames addObject:mask];
  }
  shape.morphFrames = frames;
  shape.smallSide = smallSide;
  shape.largeSide = largeSide;
  [shape windowDidResize];
  return MakeBool(env, true);
}

// animateFrame(handle: Buffer, x, y, width, height, durationMs): x/y are Electron screen
// coordinates (top-left origin). The window must keep its top-right corner.
napi_value AnimateFrame(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value args[6];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 6) {
    return MakeBool(env, false);
  }
  NopinWindowShape* shape = ShapeFor(env, args[0]);
  double x = 0, y = 0, width = 0, height = 0, duration = 0;
  if (!shape || !ReadNumber(env, args[1], &x) || !ReadNumber(env, args[2], &y) ||
      !ReadNumber(env, args[3], &width) || !ReadNumber(env, args[4], &height) ||
      !ReadNumber(env, args[5], &duration) || width <= 0 || height <= 0) {
    return MakeBool(env, false);
  }
  NSScreen* primary = NSScreen.screens.firstObject;
  if (!primary) return MakeBool(env, false);
  double cocoaY = NSHeight(primary.frame) - y - height;
  [shape animateFrameTo:NSMakeRect(x, cocoaY, width, height) duration:duration / 1000.0];
  return MakeBool(env, true);
}

// setMaterial(handle: Buffer, material: string): switches the vibrancy material in place
// (the mask stays). "none" fades the frosted glass out for the collapsed face, which renders
// clear glass of its own.
napi_value SetMaterial(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 2) {
    return MakeBool(env, false);
  }
  NopinWindowShape* shape = ShapeFor(env, args[0]);
  char name[32] = {0};
  size_t length = 0;
  if (!shape || !shape.effectView ||
      napi_get_value_string_utf8(env, args[1], name, sizeof(name), &length) != napi_ok) {
    return MakeBool(env, false);
  }
  static const struct {
    const char* name;
    NSVisualEffectMaterial material;
  } materials[] = {
      {"sidebar", NSVisualEffectMaterialSidebar},
      {"popover", NSVisualEffectMaterialPopover},
      {"menu", NSVisualEffectMaterialMenu},
      {"hud", NSVisualEffectMaterialHUDWindow},
      {"under-window", NSVisualEffectMaterialUnderWindowBackground},
      {"fullscreen-ui", NSVisualEffectMaterialFullScreenUI},
      {"tooltip", NSVisualEffectMaterialToolTip},
  };
  // "none" fades the frosted glass away (the collapsed face draws clear glass itself).
  if (strcmp(name, "none") == 0) {
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
      context.duration = 0.18;
      shape.effectView.animator.alphaValue = 0;
    }];
    return MakeBool(env, true);
  }
  for (const auto& entry : materials) {
    if (strcmp(entry.name, name) == 0) {
      shape.effectView.material = entry.material;
      shape.effectView.alphaValue = 1;
      return MakeBool(env, true);
    }
  }
  return MakeBool(env, false);
}

// setLiquidGlass(handle, visible, x, y, size, style): shows the system Liquid Glass
// (NSGlassEffectView, macOS 26+) as a circle at x/y (top-left, points) behind the web
// contents. Looked up at runtime so the module still builds with older SDKs; returns false
// where the class does not exist, and callers keep their drawn fallback.
napi_value SetLiquidGlass(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value args[6];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 6) {
    return MakeBool(env, false);
  }
  NopinWindowShape* shape = ShapeFor(env, args[0]);
  bool visible = false;
  double x = 0, y = 0, size = 0, style = 0;
  if (!shape || !shape.contentView || napi_get_value_bool(env, args[1], &visible) != napi_ok ||
      !ReadNumber(env, args[2], &x) || !ReadNumber(env, args[3], &y) ||
      !ReadNumber(env, args[4], &size) || !ReadNumber(env, args[5], &style)) {
    return MakeBool(env, false);
  }
  Class glassClass = NSClassFromString(@"NSGlassEffectView");
  if (!glassClass) return MakeBool(env, false);
  NSView* host = shape.contentView;
  if (!visible) {
    NSView* glass = shape.liquidGlass;
    shape.liquidGlass = nil;
    if (glass) {
      [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
        context.duration = 0.12;
        glass.animator.alphaValue = 0;
      } completionHandler:^{
        [glass removeFromSuperview];
      }];
    }
    return MakeBool(env, true);
  }
  NSView* glass = shape.liquidGlass;
  if (!glass) {
    glass = [glassClass new];
    @try {
      [glass setValue:@(size / 2) forKey:@"cornerRadius"];
      [glass setValue:@((NSInteger)style) forKey:@"style"];
    } @catch (NSException*) {
      return MakeBool(env, false);
    }
    glass.alphaValue = 0;
    // Behind the web contents, above Electron's (faded-out) vibrancy.
    NSVisualEffectView* effect = shape.effectView;
    if (effect && effect.superview == host) {
      [host addSubview:glass positioned:NSWindowAbove relativeTo:effect];
    } else {
      [host addSubview:glass positioned:NSWindowBelow relativeTo:nil];
    }
    shape.liquidGlass = glass;
  }
  double top = host.isFlipped ? y : NSHeight(host.bounds) - y - size;
  glass.frame = NSMakeRect(x, top, size, size);
  glass.autoresizingMask = NSViewMinXMargin | (host.isFlipped ? NSViewMaxYMargin : NSViewMinYMargin);
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = 0.18;
    glass.animator.alphaValue = 1;
  }];
  [shape.window invalidateShadow];
  return MakeBool(env, true);
}

napi_value LiquidGlassAvailable(napi_env env, napi_callback_info) {
  return MakeBool(env, NSClassFromString(@"NSGlassEffectView") != nil);
}

napi_value Init(napi_env env, napi_value exports) {
  struct Export {
    const char* name;
    napi_callback callback;
  } exported[] = {{"applyMask", ApplyMask}, {"morphMask", MorphMask}, {"animateFrame", AnimateFrame},
                     {"setMaterial", SetMaterial},
                     {"setLiquidGlass", SetLiquidGlass},
                     {"liquidGlassAvailable", LiquidGlassAvailable}};
  for (const Export& entry : exported) {
    napi_value fn;
    if (napi_create_function(env, entry.name, NAPI_AUTO_LENGTH, entry.callback, nullptr, &fn) ==
        napi_ok) {
      napi_set_named_property(env, exports, entry.name, fn);
    }
  }
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
