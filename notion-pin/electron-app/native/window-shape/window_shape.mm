// Clips Nopin's window to an Apple-style continuous-corner outline, and morphs that outline
// between the expanded squircle and the collapsed circle in step with native resizing.
//
// Electron exposes only on/off rounded corners for frameless windows. One nine-slice mask
// image clips the vibrancy glass through the documented NSVisualEffectView.maskImage (the
// same mechanism Electron uses for its own frameless corners). When asked, the same image
// also clips the web contents and any sheet dimming through a layer mask, set on
// the same step, so the two outlines can never disagree. The collapsed window leaves web
// contents unclipped so its artwork can break out of the glass outline.
// The outline geometry comes from JavaScript.

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>
#import "task_panels.h"
#import "settings.h"
#import "tab_lens.h"
#import "toast.h"
#import "orb.h"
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
@property(nonatomic, weak) CALayer* clipLayer;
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
@property(nonatomic, strong) NopinOrb* orb;
@property(nonatomic, strong) NopinTabLens* tabLens;
@property(nonatomic, weak) NopinToast* toast;
@property(nonatomic, strong) NSMutableArray<NSView*>* controlGlass;
@end

@implementation NopinWindowShape

// The task lens sits between the window material and Chromium. Keep a separate
// view from the collapsed face so neither animation changes the other's geometry.
- (void)clearTabGlass {
  [self.tabLens invalidate];
  [self.tabLens.surface removeFromSuperview];
  self.tabLens = nil;
}

- (void)installGlassSurface:(NSView*)glass {
  NSView* host = self.contentView;
  glass.autoresizingMask = NSViewMaxXMargin |
      (host.isFlipped ? NSViewMaxYMargin : NSViewMinYMargin);
  NSView* effect = self.effectView;
  if (effect && effect.superview == host) {
    [host addSubview:glass positioned:NSWindowAbove relativeTo:effect];
  } else {
    [host addSubview:glass positioned:NSWindowBelow relativeTo:nil];
  }
}

// One persistent view per window action. Reuse surfaces across resizes and zoom.
- (void)clearControlGlass {
  for (NSView* glass in self.controlGlass) [glass removeFromSuperview];
  self.controlGlass = nil;
}

- (BOOL)placeControls:(const std::vector<NSRect>&)rects {
  if (!self.controlGlass) self.controlGlass = [NSMutableArray array];
  while (self.controlGlass.count > rects.size()) {
    [self.controlGlass.lastObject removeFromSuperview];
    [self.controlGlass removeLastObject];
  }
  for (size_t i = 0; i < rects.size(); ++i) {
    if (i == self.controlGlass.count) {
      NSView* glass = NopinNewGlassView();
      if (!self.contentView || !glass) {
        [self clearControlGlass];
        return NO;
      }
      [self installGlassSurface:glass];
      [self.controlGlass addObject:glass];
    }
    NSView* glass = self.controlGlass[i];
    NSRect rect = rects[i];
    if (!self.contentView.isFlipped) rect.origin.y = NSHeight(self.contentView.bounds) - NSMaxY(rect);
    glass.frame = rect;
    [glass setValue:@(NSHeight(rect) / 2) forKey:@"cornerRadius"];
  }
  return YES;
}

- (BOOL)showTabGlass:(NSRect)rect animate:(BOOL)animate {
  NSView* host = self.contentView;
  if (!host) return NO;
  if (!host.isFlipped) rect.origin.y = NSHeight(host.bounds) - NSMaxY(rect);
  if (!self.tabLens) {
    self.tabLens = [NopinTabLens new];
    self.tabLens.surface.identifier = @"nopin-task-lens";
    [self installGlassSurface:self.tabLens.surface];
    animate = NO;
  }
  [self.tabLens moveTo:rect animate:animate];
  return YES;
}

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
    if (self.clipLayer.mask == self.contentMask) self.clipLayer.mask = nil;
    self.clipLayer = nil;
    self.contentMask = nil;
    return;
  }

  // AppKit adds sheet dimming beside the web content. Clip their common
  // frame when it matches this frameless window, leaving system masks alone.
  contentView.wantsLayer = YES;
  if (!self.contentMask) {
    CALayer* frame = contentView.superview.layer;
    self.clipLayer = frame && !frame.mask && CGRectEqualToRect(frame.bounds, contentView.frame)
        ? frame : contentView.layer;
    self.contentMask = [CALayer layer];
    self.clipLayer.mask = self.contentMask;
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
  self.contentMask.frame = self.clipLayer.bounds;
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
  if (self.contentMask && self.clipLayer) {
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    self.contentMask.frame = self.clipLayer.bounds;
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
                                          [strongShape.orb removeFromSuperview];
                                          strongShape.orb = nil;
                                          [strongShape clearTabGlass];
                                          [strongShape clearControlGlass];
                                          [strongShape.toast removeFromSuperview];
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
// its own material.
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
  // "none" fades the frosted glass away (the orb supplies its own material).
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

NSDictionary* ReadRequest(napi_env env, napi_value value) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok ||
      !length || length > 1024 * 1024) return nil;
  NSMutableData* data = [NSMutableData dataWithLength:length + 1];
  if (napi_get_value_string_utf8(env, value, (char*)data.mutableBytes, length + 1, &length) != napi_ok)
    return nil;
  data.length = length;
  NSDictionary* request = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  if (![request isKindOfClass:NSDictionary.class]) return nil;
  return request;
}

// Install only when every layer is ready. A failed SVG decode must leave
// the renderer free to display its complete fallback, never a blank button.
napi_value SetOrb(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || !argc)
    return MakeBool(env, false);
  NopinWindowShape* shape = ShapeFor(env, args[0]);
  NSView* host = shape.contentView;
  if (!host) return MakeBool(env, false);
  [shape.orb removeFromSuperview];
  shape.orb = nil;
  if (argc == 1) return MakeBool(env, true);
  NSDictionary* request = ReadRequest(env, args[1]);
  if (!request) return MakeBool(env, false);
  @try {
    NopinOrb* orb = [[NopinOrb alloc] initWithFrame:host.bounds artwork:request];
    if (!orb) return MakeBool(env, false);
    orb.alphaValue = 0;
    NSView* effect = shape.effectView;
    if (effect.superview == host) [host addSubview:orb positioned:NSWindowAbove relativeTo:effect];
    else [host addSubview:orb positioned:NSWindowBelow relativeTo:nil];
    shape.orb = orb;
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
      context.duration = 0.18;
      orb.animator.alphaValue = 1;
    }];
    [shape.window invalidateShadow];
    return MakeBool(env, true);
  } @catch (NSException*) {
    [shape.orb removeFromSuperview];
    shape.orb = nil;
    return MakeBool(env, false);
  }
}

napi_value OrbFeedback(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  int32_t state = 0;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 2 ||
      napi_get_value_int32(env, args[1], &state) != napi_ok || state < 0 || state > 2)
    return MakeBool(env, false);
  NopinOrb* orb = ShapeFor(env, args[0]).orb;
  [orb feedback:state];
  return MakeBool(env, orb != nil);
}

napi_value SetToast(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || !argc)
    return MakeBool(env, false);
  NopinWindowShape* shape = ShapeFor(env, args[0]);
  if (!shape) return MakeBool(env, false);
  if (argc == 1) {
    [shape.toast dismiss];
    return MakeBool(env, true);
  }
  [shape.toast removeFromSuperview];
  NopinToast* toast = [NopinToast new];
  @try {
    if (![toast presentIn:shape.contentView request:ReadRequest(env, args[1])])
      return MakeBool(env, false);
    shape.toast = toast;
    return MakeBool(env, true);
  } @catch (NSException*) {
    [toast removeFromSuperview];
    return MakeBool(env, false);
  }
}

napi_value SetControlGlass(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  uint32_t count = 0;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 2 ||
      napi_get_array_length(env, args[1], &count) != napi_ok || count > 4) return MakeBool(env, false);
  NopinWindowShape* shape = ShapeFor(env, args[0]);
  if (!shape) return MakeBool(env, false);
  std::vector<NSRect> rects;
  for (uint32_t i = 0; i < count; ++i) {
    napi_value item;
    double x, y, width, height;
    if (napi_get_element(env, args[1], i, &item) != napi_ok ||
        !ReadProperty(env, item, "x", &x) || !ReadProperty(env, item, "y", &y) ||
        !ReadProperty(env, item, "width", &width) || !ReadProperty(env, item, "height", &height) ||
        width != height || width <= 0 || width > 512) return MakeBool(env, false);
    rects.push_back(NSMakeRect(x, y, width, height));
  }
  @try {
    return MakeBool(env, [shape placeControls:rects]);
  } @catch (NSException*) {
    [shape clearControlGlass];
    return MakeBool(env, false);
  }
}

// setTabGlass(handle, target | null, animate). Positions are in window points.
napi_value SetTabGlass(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 3)
    return MakeBool(env, false);
  NopinWindowShape* shape = ShapeFor(env, args[0]);
  napi_valuetype type;
  if (!shape || napi_typeof(env, args[1], &type) != napi_ok) return MakeBool(env, false);
  if (type == napi_null) {
    [shape clearTabGlass];
    return MakeBool(env, true);
  }
  double x, y, width, height;
  bool animate = false;
  if (!ReadProperty(env, args[1], "x", &x) || !ReadProperty(env, args[1], "y", &y) ||
      !ReadProperty(env, args[1], "width", &width) || !ReadProperty(env, args[1], "height", &height) ||
      napi_get_value_bool(env, args[2], &animate) != napi_ok) return MakeBool(env, false);
  @try {
    return MakeBool(env, [shape showTabGlass:NSMakeRect(x, y, width, height) animate:animate]);
  } @catch (NSException*) {
    [shape clearTabGlass];
    return MakeBool(env, false);
  }
}

napi_value LiquidGlassAvailable(napi_env env, napi_callback_info) {
  return MakeBool(env, NSClassFromString(@"NSGlassEffectView") != nil);
}

// Return through Node's event loop even when AppKit is running a menu/sheet
// tracking loop. No JS handles are accessed by an AppKit delegate.
void DeliverPanelResult(napi_env env, napi_value callback, void*, void* raw) {
  NSString* result = (__bridge_transfer NSString*)raw;
  if (!env || !callback) return;
  napi_value receiver, value;
  napi_get_undefined(env, &receiver);
  if (result) napi_create_string_utf8(env, result.UTF8String, NAPI_AUTO_LENGTH, &value);
  else napi_get_null(env, &value);
  napi_call_function(env, receiver, callback, 1, &value, nullptr);
}

napi_value TaskPanel(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || !argc)
    return MakeBool(env, false);
  NSView* host = ShapeFor(env, args[0]).contentView;
  if (!host) return MakeBool(env, false);
  if (argc == 1) {
    CloseSettings(host);
    DismissTaskPanel(host);
    return MakeBool(env, true);
  }
  NSDictionary* request = ReadRequest(env, args[1]);
  if (!request) return MakeBool(env, false);
  if (argc == 2) {
    UpdateSettings(host, request);
    return MakeBool(env, true);
  }
  napi_value name;
  napi_create_string_utf8(env, "NopinTaskPanel", NAPI_AUTO_LENGTH, &name);
  napi_threadsafe_function callback;
  if (napi_create_threadsafe_function(env, args[2], nullptr, name, 0, 1, nullptr, nullptr, nullptr,
                                      DeliverPanelResult, &callback) != napi_ok) return MakeBool(env, false);
  void (^deliver)(NSString*, BOOL) = ^(NSString* result, BOOL finished) {
    void* raw = (__bridge_retained void*)result;
    if (napi_call_threadsafe_function(callback, raw, napi_tsfn_nonblocking) != napi_ok && raw)
      CFRelease(raw);
    if (finished) napi_release_threadsafe_function(callback, napi_tsfn_release);
  };
  if ([request[@"kind"] isEqual:@"settings"]) {
    ShowSettings(host, request, ^(NSDictionary* event, BOOL finished) {
      NSData* json = [NSJSONSerialization dataWithJSONObject:event options:0 error:nil];
      deliver([[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding], finished);
    });
  } else {
    PresentTaskPanel(host, request, ^(NSString* result) { deliver(result, YES); });
  }
  return MakeBool(env, true);
}

napi_value Init(napi_env env, napi_value exports) {
  struct Export {
    const char* name;
    napi_callback callback;
  } exported[] = {{"applyMask", ApplyMask}, {"morphMask", MorphMask}, {"animateFrame", AnimateFrame},
                     {"setMaterial", SetMaterial},
                     {"setOrb", SetOrb},
                     {"orbFeedback", OrbFeedback},
                     {"setTabGlass", SetTabGlass},
                     {"setToast", SetToast},
                     {"setControlGlass", SetControlGlass},
                     {"taskPanel", TaskPanel},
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
