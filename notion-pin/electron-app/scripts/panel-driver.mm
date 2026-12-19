// Loaded only by the isolated Electron UI test. Drive real AppKit controls in
// this process without Accessibility permission or global input synthesis.
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <node_api.h>

static NSView* Find(NSView* parent, Class cls, NSString* title = nil) {
  if ([parent isKindOfClass:cls] && (!title || [[(NSButton*)parent title] isEqual:title])) return parent;
  for (NSView* child in parent.subviews) {
    if (NSView* match = Find(child, cls, title)) return match;
  }
  return nil;
}

static void Later(void (^action)(void)) {
  NSTimer* timer = [NSTimer timerWithTimeInterval:0.45 repeats:NO block:^(NSTimer*) { action(); }];
  [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
}

static NSButton* CalendarButton(NSView* view, NSString* identifier) {
  for (NSView* child in view.subviews) {
    if ([child isKindOfClass:NSButton.class] && [child.identifier isEqual:identifier]) return (NSButton*)child;
  }
  return nil;
}

static void CalendarKey(NSView* view, unsigned short code, NSString* chars) {
  [view.window sendEvent:[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0
      timestamp:0 windowNumber:view.window.windowNumber context:nil characters:chars
      charactersIgnoringModifiers:chars isARepeat:NO keyCode:code]];
}

// Capture only synthetic panels in the disposable test app.
static void CaptureSheet(NSView* view, NSString* name) {
  NSBitmapImageRep* bitmap = [view bitmapImageRepForCachingDisplayInRect:view.bounds];
  [view cacheDisplayInRect:view.bounds toBitmapImageRep:bitmap];
  // A view capture excludes the system popover backing. Give transparent
  // pixels a neutral window background so text is legible in either theme.
  if (CalendarButton(view, @"today")) {
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    [view.effectiveAppearance performAsCurrentDrawingAppearance:^{
      [NSColor.windowBackgroundColor setFill];
      NSRectFillUsingOperation(NSMakeRect(0, 0, bitmap.pixelsWide, bitmap.pixelsHigh),
                               NSCompositingOperationDestinationOver);
    }];
    [NSGraphicsContext restoreGraphicsState];
  }
  NSData* png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
  [png writeToFile:[@"dist/window-check" stringByAppendingPathComponent:name] atomically:YES];
}

static BOOL ClickFieldLabel(NSTextField* field) {
  NSPoint label = [field.superview convertPoint:NSMakePoint(62, NSMidY(field.frame)) toView:nil];
  for (NSUInteger i = 0; i < 2; ++i) {
    [field.window sendEvent:[NSEvent mouseEventWithType:i ? NSEventTypeLeftMouseUp : NSEventTypeLeftMouseDown
        location:label modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime
        windowNumber:field.window.windowNumber context:nil eventNumber:0 clickCount:1 pressure:1]];
  }
  return field.currentEditor && field.window.firstResponder == field.currentEditor;
}

static BOOL UsesDarkAppearance(NSView* view) {
  return [[view.effectiveAppearance bestMatchFromAppearancesWithNames:
      @[NSAppearanceNameAqua, NSAppearanceNameDarkAqua]] isEqual:NSAppearanceNameDarkAqua];
}

// Exercise the secure and plain editors with synthetic values only.
static BOOL CheckSettingsFields(NSView* view) {
  NSSecureTextField* token = (NSSecureTextField*)Find(view, NSSecureTextField.class);
  NSTextField* plain = nil;
  NSTextField* url = nil;
  NSButton* reveal = nil;
  NSInteger icons = 0;
  for (NSView* item in token.superview.subviews) {
    if ([item isKindOfClass:NSTextField.class]) {
      NSTextField* field = (NSTextField*)item;
      if (!field.editable) continue;
      if (field.bezeled || field.bordered || field.drawsBackground ||
          field.alignment != NSTextAlignmentRight || NSWidth(field.frame) < 100) return NO;
      if (fabs(NSHeight(field.frame) - field.intrinsicContentSize.height) > 0.5) return NO;
      if ([field.accessibilityLabel isEqual:@"Database URL"]) url = field;
      else if (field != token) plain = field;
    } else if ([item isKindOfClass:NSButton.class]) {
      NSButton* button = (NSButton*)item;
      if (!button.image) continue;
      if (!button.showsBorderOnlyWhileMouseInside || NSMinX(button.frame) < NSMaxX(token.frame) ||
          fabs(NSMidY(button.frame) - NSMidY(token.frame)) > 0.5) return NO;
      if (button.action == @selector(toggleToken:)) reveal = button;
      icons++;
    }
  }
  if (icons != 2 || !url || !plain || !reveal || !NSEqualRects(token.frame, plain.frame)) return NO;
  if (fabs(NSMidY(token.frame) - NSMidY(url.frame) - 40) > 0.5 ||
      !ClickFieldLabel(url) || !ClickFieldLabel(token)) return NO;
  [view.window makeFirstResponder:nil];
  token.stringValue = @"Sample text";
  url.stringValue = @"https://www.notion.so/example";
  [view.window makeFirstResponder:token];
  [token.currentEditor setSelectedRange:NSMakeRange(token.stringValue.length, 0)];
  CaptureSheet(view, @"native-masked.png");
  [reveal performClick:nil];
  if (!token.hidden || plain.hidden || ![plain.stringValue isEqual:@"Sample text"]) return NO;
  [plain.currentEditor setSelectedRange:NSMakeRange(plain.stringValue.length, 0)];
  CaptureSheet(view, @"native-revealed.png");
  [reveal performClick:nil];
  return !token.hidden && plain.hidden && [token.stringValue isEqual:@"Sample text"];
}

// Inspect the popup itself: the whole row is clickable, but the menu should
// fit its options and align with the right edge below that row.
static BOOL CheckMappingMenu(NSPopUpButton* field, NSUInteger index) {
  NSRect row = [field.window convertRectToScreen:[field convertRect:field.bounds toView:nil]];
  NSMenu* menu = field.menu;
  CGFloat naturalWidth = menu.size.width;
  __block BOOL aligned = NO;
  Later(^{
    for (NSWindow* window in NSApp.windows) {
      if (!window.visible || window.level < NSPopUpMenuWindowLevel) continue;
      NSRect frame = window.frame;
      CGFloat gap = NSMinY(row) - NSMaxY(frame);
      if (fabs(NSMaxX(frame) - NSMaxX(row)) <= 1 && fabs(NSWidth(frame) - naturalWidth) <= 2 &&
          menu.minimumWidth == 0 &&
          gap >= 0 && gap <= 12) aligned = YES;
    }
    if (aligned && field.selectedItem.state == NSControlStateValueOn && ![menu itemAtIndex:0].hidden)
      [menu performActionForItemAtIndex:0];
    [menu cancelTracking];
  });
  if (index == 0) {
    NSPoint arrow = [field convertPoint:NSMakePoint(NSWidth(field.bounds) - 20, NSMidY(field.bounds)) toView:nil];
    [field mouseDown:[NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:arrow modifierFlags:0
        timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:field.window.windowNumber
        context:nil eventNumber:0 clickCount:1 pressure:1]];
  } else if (index == 1) {
    [field keyDown:[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0
        timestamp:0 windowNumber:field.window.windowNumber context:nil characters:@" "
        charactersIgnoringModifiers:@" " isARepeat:NO keyCode:49]];
  } else {
    [field performClick:nil];
  }
  return aligned && field.indexOfSelectedItem == 0;
}

// Each mapping row is one native choice, from its label to the trailing arrows.
static BOOL CheckMappingRows(NSView* view, NSButton* save) {
  NSView* group = Find(view, NSPopUpButton.class).superview;
  NSArray* names = @[@"Task title", @"Status", @"Date"];
  NSUInteger count = 0;
  for (NSView* item in group.subviews) {
    if (![item isKindOfClass:NSPopUpButton.class]) continue;
    NSPopUpButton* field = (NSPopUpButton*)item;
    if (count >= names.count || ![field.accessibilityLabel isEqual:names[count]] ||
        field.bordered || field.pullsDown || field.alignment != NSTextAlignmentRight ||
        NSWidth(field.frame) != NSWidth(group.bounds) || NSHeight(field.frame) != 40 ||
        !field.enabled || !field.selectedItem.representedObject) return NO;
    NSInteger selected = field.indexOfSelectedItem;
    if (!CheckMappingMenu(field, count) || save.enabled) return NO;
    [field selectItemAtIndex:selected];
    [field sendAction:field.action to:field.target];
    if (!save.enabled || ![field.toolTip isEqual:field.titleOfSelectedItem]) return NO;
    count++;
  }
  return count == names.count;
}

static void DragTab(NSButton* tab, NSEventType type, CGFloat x) {
  NSPoint point = [tab.superview convertPoint:NSMakePoint(x, NSMidY(tab.frame)) toView:nil];
  NSEvent* event = [NSEvent mouseEventWithType:type location:point modifierFlags:0
      timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:tab.window.windowNumber
      context:nil eventNumber:0 clickCount:1 pressure:1];
  [tab.window sendEvent:event];
}

static napi_value InspectToast(napi_env env, napi_callback_info info) {
  NSString* message = @"";
  for (NSWindow* window in NSApp.windows) {
    NSView* host = window.contentView;
    for (NSView* view in host.subviews) {
      if (![view.identifier isEqual:@"nopin-toast"]) continue;
      NSTextField* label = (NSTextField*)Find(view, NSTextField.class);
      NSImageView* icon = (NSImageView*)Find(view, NSImageView.class);
      Class expected = NSClassFromString(@"NSGlassEffectView") ?: NSVisualEffectView.class;
      CGFloat bottom = host.isFlipped ? NSHeight(host.bounds) - NSMaxY(view.frame) : NSMinY(view.frame);
      NSPoint center = NSMakePoint(NSMidX(view.frame), NSMidY(view.frame));
      if (message.length || view.hidden || !label || !icon.image || !Find(view, expected) ||
          !NSContainsRect(host.bounds, view.frame) || bottom < 56 ||
          fabs(center.x - NSMidX(host.bounds)) > 0.5 || [view hitTest:center] ||
          !NSContainsRect(view.bounds, label.frame) || !NSContainsRect(view.bounds, icon.frame)) {
        message = @"Invalid or overlapping native toast";
        break;
      }
      message = label.stringValue;
    }
  }
  napi_value result;
  napi_create_string_utf8(env, message.UTF8String, NAPI_AUTO_LENGTH, &result);
  return result;
}

static napi_value InspectOrb(napi_env env, napi_callback_info info) {
  int count = 0;
  for (NSWindow* window in NSApp.windows) {
    for (NSView* view in window.contentView.subviews) {
      if (![view.identifier isEqual:@"nopin-orb"]) continue;
      NSView* material = view.subviews.firstObject;
      Class expected = NSClassFromString(@"NSGlassEffectView") ?: NSVisualEffectView.class;
      if (window.contentView.superview.layer.mask || window.contentView.layer.mask ||
          ![material isKindOfClass:expected] || view.alphaValue < 0.99 ||
          !NSEqualSizes(view.bounds.size, NSMakeSize(60, 60)) || view.subviews.count != 4 ||
          !NSContainsRect(view.bounds, material.frame) || NSWidth(material.frame) < 44 ||
          NSWidth(material.frame) != NSHeight(material.frame)) {
        count = -1;
        break;
      }
      CaptureSheet(view, @"native-orb.png");
      count++;
    }
  }
  napi_value result;
  napi_create_int32(env, count, &result);
  return result;
}

static napi_value Install(napi_env env, napi_value exports) {
  napi_value inspect;
  napi_create_function(env, "inspectOrb", NAPI_AUTO_LENGTH, InspectOrb, nullptr, &inspect);
  napi_set_named_property(env, exports, "inspectOrb", inspect);
  napi_create_function(env, "inspectToast", NAPI_AUTO_LENGTH, InspectToast, nullptr, &inspect);
  napi_set_named_property(env, exports, "inspectToast", inspect);
  NSNotificationCenter* center = NSNotificationCenter.defaultCenter;
  [center addObserverForName:NSMenuDidBeginTrackingNotification object:nil queue:nil
                  usingBlock:^(NSNotification* note) {
    NSMenu* menu = note.object;
    if (![menu.title isEqual:@"Task status"]) return;
    Later(^{
      // The selected row keeps its plain accessible name despite the attachment.
      BOOL fourStatuses = menu.numberOfItems == 4;
      NSMenuItem* current = [menu itemAtIndex:fourStatuses ? 1 : 0];
      NSInteger i = [menu indexOfItemWithTitle:@"In progress"];
      NSAttributedString* title = current.attributedTitle;
      NSTextAttachment* check = title.length ?
          [title attribute:NSAttachmentAttributeName atIndex:title.length - 1 effectiveRange:nil] : nil;
      BOOL symbols = NSEqualSizes(current.image.size, NSMakeSize(16, 16)) &&
                     current.onStateImage.size.width <= 1 && check.image.symbolConfiguration != nil;
      if (i >= 0 && current.state == NSControlStateValueOn && symbols &&
          [current.accessibilityLabel isEqual:fourStatuses ? @"On hold" : @"Not started"]) {
        [menu performActionForItemAtIndex:i];
      }
      [menu cancelTracking];
    });
  }];
  [center addObserverForName:NSPopoverDidShowNotification object:nil queue:nil
                  usingBlock:^(NSNotification* note) {
    NSPopover* popover = note.object;
    NSView* view = popover.contentViewController.view;
    if (!CalendarButton(view, @"today")) return;
    static NSInteger scenario = 0;
    Later(^{
      switch (scenario++) {
        case 0: {
          CaptureSheet(view, @"calendar-november.png");
          NSButton* selected = CalendarButton(view, @"2026-11-26");
          if (selected.state != NSControlStateValueOn || NSWidth(selected.frame) < 32 ||
              NSHeight(selected.frame) < 32) { [CalendarButton(view, @"clear") performClick:nil]; break; }
          [CalendarButton(view, @"next") performClick:nil];
          if (!CalendarButton(view, @"2026-12-20")) { [CalendarButton(view, @"clear") performClick:nil]; break; }
          [CalendarButton(view, @"next") performClick:nil];
          Later(^{
            NSButton* last = CalendarButton(view, @"2027-01-31");
            NSButton* clear = CalendarButton(view, @"clear");
            if (!last || last.hidden || NSMaxY(last.frame) > NSMinY(clear.frame) ||
                NSMaxY(clear.frame) > NSHeight(view.bounds)) {
              [clear performClick:nil];
              return;
            }
            CalendarKey(view, 53, @"\033");
          });
          break;
        }
        case 1:
          [CalendarButton(view, @"previous") performClick:nil];
          [CalendarButton(view, @"2028-02-29") performClick:nil];
          break;
        case 2:
          CalendarKey(view, 124, @"\uF703");
          CalendarKey(view, 36, @"\r");
          break;
        case 3:
          if (!CalendarButton(view, @"clear")) [CalendarButton(view, @"today") performClick:nil];
          break;
        default: [CalendarButton(view, @"clear") performClick:nil]; break;
      }
    });
  }];
  [center addObserverForName:NSWindowWillBeginSheetNotification object:nil queue:nil
                  usingBlock:^(NSNotification* note) {
    NSWindow* parent = note.object;
    Later(^{
      NSView* view = parent.attachedSheet.contentView;
      if (Find(view, NSSecureTextField.class) && Find(view, NSPopUpButton.class)) {
        if (Find(view, NSSlider.class)) return;
        CGFloat expectedAlpha = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency ? 1 : 0.40;
        if (fabs(view.subviews.firstObject.alphaValue - expectedAlpha) > 0.001) return;
        NSButton* connection = (NSButton*)Find(view, NSButton.class, @"Connection");
        NSButton* mapping = (NSButton*)Find(view, NSButton.class, @"Field Mapping");
        NSView* rail = connection.superview;
        if (!connection || !mapping || rail != mapping.superview || connection.bordered || mapping.bordered ||
            connection.state != NSControlStateValueOn || mapping.state != NSControlStateValueOff) return;
        NSView* lens = rail.subviews.firstObject;
        Class material = NSClassFromString(@"NSGlassEffectView") ?: NSVisualEffectView.class;
        if (![lens isKindOfClass:material] || ![lens.identifier isEqual:@"nopin-settings-lens"] ||
            !NSEqualRects(lens.frame, connection.frame) || rail.subviews.count != 3 ||
            !NSEqualSizes(connection.frame.size, mapping.frame.size) ||
            !NSEqualRects(NSUnionRect(connection.frame, mapping.frame), NSInsetRect(rail.bounds, 4, 4))) return;
        NSButton* close = (NSButton*)Find(view, NSButton.class, @"Cancel");
        NSButton* primary = (NSButton*)Find(view, NSButton.class, @"Save & Verify");
        // AppKit can temporarily remove Return when the sheet isn't key.
        if (!primary || view.window.defaultButtonCell != primary.cell ||
            primary.controlSize != NSControlSizeLarge || close.controlSize != NSControlSizeLarge ||
            NSMaxX(close.frame) > NSMinX(primary.frame) ||
            fabs(NSMidY(close.frame) - NSMidY(primary.frame)) > 0.5 ||
            ![close.keyEquivalent isEqual:@"\033"]) return;
        // The parent dimmer is outside the web content. The common frame
        // must be clipped too, including after restoring the floating orb.
        CALayer* frame = parent.contentView.superview.layer;
        if (!frame.mask || !CGRectEqualToRect(frame.bounds, frame.mask.frame)) return;
        NSButton* disconnect = (NSButton*)Find(view, NSButton.class, @"Disconnect Notion");
        NSSwitch* darkMode = (NSSwitch*)Find(view, NSSwitch.class);
        BOOL wasDark = UsesDarkAppearance(view);
        if (!darkMode || darkMode.hidden || ![darkMode.accessibilityLabel isEqual:@"Dark Mode"] ||
            (darkMode.state == NSControlStateValueOn) != wasDark) return;
        NSView* rows = Find(view, NSSecureTextField.class).superview;
        NSRect form = [rows convertRect:rows.bounds toView:view];
        if (!disconnect || NSMinY(rail.frame) - NSMaxY(form) != 14 ||
            NSHeight(view.bounds) - NSMaxY(rail.frame) != 16 ||
            NSMinX(form) != NSWidth(view.bounds) - NSMaxX(form) ||
            !NSEqualRects(view.bounds, view.subviews.firstObject.frame) ||
            !NSEqualRects(view.bounds, view.subviews[1].frame)) return;
        if (!disconnect.hidden) {
          if (!disconnect.hasDestructiveAction ||
              NSWidth(disconnect.frame) + 0.5 < disconnect.intrinsicContentSize.width ||
              NSMinY(form) - MAX(NSMaxY(disconnect.frame), NSMaxY(darkMode.frame)) != 24 ||
              MIN(NSMinY(disconnect.frame), NSMinY(darkMode.frame)) - NSMaxY(primary.frame) != 24 ||
              NSMidY(disconnect.frame) != NSMidY(darkMode.frame) ||
              NSMaxX(disconnect.frame) >= NSMinX(darkMode.frame)) return;
          CaptureSheet(view, @"native-connected.png");
          // With no token the save action validates locally and grows the sheet.
          NSSize normal = view.bounds.size;
          [primary performClick:nil];
          if (NSHeight(view.bounds) <= normal.height ||
              !NSEqualRects(view.bounds, view.subviews.firstObject.frame)) return;
          [connection performClick:nil];
          if (!NSEqualSizes(view.bounds.size, normal)) return;
          if (!CheckSettingsFields(view)) { [close performClick:nil]; return; }
          NSRect sheetFrame = view.window.frame, actionFrame = primary.frame, cancelFrame = close.frame;
          NSRect connectionFrame = connection.frame, mappingFrame = mapping.frame;
          // Checking only the endpoints would also pass if the lens jumped
          // instantly. Observe the actual glide without sampling on a deadline.
          __block BOOL sawLift = NO;
          lens.postsFrameChangedNotifications = YES;
          BOOL expectLift = !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
          id motion = [NSNotificationCenter.defaultCenter addObserverForName:NSViewFrameDidChangeNotification object:lens
              queue:nil usingBlock:^(NSNotification* change) {
            NSRect frame = [(NSView*)change.object frame];
            if (NSMidX(frame) > NSMidX(connectionFrame) && NSMidX(frame) < NSMidX(mappingFrame) &&
                NSHeight(frame) > NSHeight(connectionFrame)) sawLift = YES;
          }];
          [mapping performClick:nil];
          Later(^{
            [NSNotificationCenter.defaultCenter removeObserver:motion];
            if (sawLift != expectLift) {
              [close performClick:nil]; return;
            }
            if (rail.subviews.firstObject != lens || !NSEqualRects(lens.frame, mappingFrame) ||
                mapping.state != NSControlStateValueOn || connection.state != NSControlStateValueOff ||
                !connection.enabled || !mapping.enabled) return;
            if (!NSEqualRects(view.window.frame, sheetFrame) || !NSEqualRects(primary.frame, actionFrame) ||
                !NSEqualRects(close.frame, cancelFrame) || !NSEqualRects(connection.frame, connectionFrame) ||
                !NSEqualRects(mapping.frame, mappingFrame)) { [close performClick:nil]; return; }
            NSButton* save = (NSButton*)Find(view, NSButton.class, @"Save Mapping");
            NSView* fields = Find(view, NSPopUpButton.class).superview;
            NSRect group = [fields convertRect:fields.bounds toView:view];
            if (!disconnect.hidden || !darkMode.hidden || NSMinY(group) - NSMaxY(save.frame) < 24 ||
                NSMaxY(group) != NSMaxY(form) || !CheckMappingRows(view, save)) {
              [close performClick:nil]; return;
            }
            CaptureSheet(view, @"native-fields.png");
            // Drag the selected glass partway, then release over Connection.
            CGFloat mid = NSMidX(rail.bounds);
            DragTab(mapping, NSEventTypeLeftMouseDown, NSMidX(mappingFrame));
            DragTab(mapping, NSEventTypeLeftMouseDragged, mid);
            BOOL follows = fabs(NSMidX(lens.frame) - mid) < 1;
            DragTab(mapping, NSEventTypeLeftMouseUp, NSMidX(connectionFrame));
            if (!follows || connection.state != NSControlStateValueOn) {
              [close performClick:nil]; return;
            }
            // Redirect with an arrow key before the drag has finished settling.
            [connection keyDown:[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
                modifierFlags:0 timestamp:0 windowNumber:view.window.windowNumber context:nil
                characters:@"\uF703" charactersIgnoringModifiers:@"\uF703" isARepeat:NO keyCode:124]];
            Later(^{
              if (!NSEqualRects(lens.frame, mappingFrame) || mapping.state != NSControlStateValueOn) {
                [close performClick:nil]; return;
              }
              [save performClick:nil];
            });
          });
          return;
        }
        CaptureSheet(view, @"native-connection.png");
        NSSize original = view.bounds.size;
        [darkMode performClick:nil];
        Later(^{
          if (UsesDarkAppearance(view) == wasDark || UsesDarkAppearance(parent.contentView) == wasDark ||
              (darkMode.state == NSControlStateValueOn) == wasDark) return;
          [mapping performClick:nil];
          Later(^{
            if (!darkMode.hidden || !NSEqualRects(view.bounds, view.subviews.firstObject.frame)) return;
            [connection performClick:nil];
            Later(^{
              if (!darkMode.hidden && NSEqualSizes(view.bounds.size, original)) [close performClick:nil];
            });
          });
        });
        return;
      }
      NSButton* cancel = (NSButton*)Find(view, NSButton.class, @"Cancel");
      NSButton* disconnect = (NSButton*)Find(view, NSButton.class, @"Disconnect");
      if (disconnect.hasDestructiveAction && cancel && ![disconnect.keyEquivalent isEqual:@"\r"]) {
        [cancel performClick:nil];
      }
    });
  }];
  return exports;
}
NAPI_MODULE(panel_driver, Install)
