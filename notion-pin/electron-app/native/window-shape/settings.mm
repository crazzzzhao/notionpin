#import "settings.h"
#import "symbol.h"
#import "tab_lens.h"
#import "task_panels.h"
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>

// Retain the subtle neutral tint of the maximum Glass setting.
@interface NopinSettingsBacking : NSView
@property(nonatomic) BOOL reduceTransparency;
@end

@implementation NopinSettingsBacking
- (void)drawRect:(NSRect)dirtyRect {
  NSColor* fill = self.reduceTransparency ? [NSColor.controlBackgroundColor colorWithAlphaComponent:1]
                                          : [NSColor.secondaryLabelColor colorWithAlphaComponent:0.13];
  [fill setFill];
  NSRectFillUsingOperation(dirtyRect, NSCompositingOperationSourceOver);
}
@end

static char kSettings;
static constexpr CGFloat kEditorHeight = 40;
static constexpr CGFloat kPickerHeight = 40;
static constexpr CGFloat kLabelX = 38;
static constexpr CGFloat kInset = 16;
static constexpr CGFloat kSectionGap = 24;
static constexpr CGFloat kTokenAccessories = 68;

static CGFloat LabelWidth(NSString* text) {
  return ceil([text sizeWithAttributes:@{NSFontAttributeName:[NSFont systemFontOfSize:13]}].width);
}

static void DrawRowDivider(NSView* view, CGFloat y) {
  CGFloat pixel = 1 / MAX(view.window.backingScaleFactor, 1);
  [[NSColor.labelColor colorWithAlphaComponent:0.07] setFill];
  NSRectFillUsingOperation(NSMakeRect(kLabelX, view.isFlipped ? y - pixel : y,
                                     NSWidth(view.bounds) - kLabelX - 12, pixel),
                           NSCompositingOperationSourceOver);
}

// The whole row is clickable. Open the menu below its right-aligned value.
@interface NopinMappingField : NSPopUpButton
@property(nonatomic, strong) NSImage* symbol;
@property(nonatomic, strong) NSImage* chevrons;
@property(nonatomic) BOOL hasDivider;
@end

@implementation NopinMappingField
- (void)performClick:(id)sender {
  if (!self.enabled || !self.window || self.hiddenOrHasHiddenAncestor) return;
  NSRect row = self.bounds;
  NSMenu* menu = self.menu;
  // Let AppKit size the menu to the longest option and its checkmark column.
  // The popup origin is the top-left corner in LTR and the top-right in RTL.
  CGFloat x = NSMaxX(row);
  if (self.userInterfaceLayoutDirection == NSUserInterfaceLayoutDirectionLeftToRight)
    x -= menu.size.width;
  CGFloat y = self.isFlipped ? NSMaxY(row) + 9 : NSMinY(row) - 9;
  [self highlight:YES];
  [menu popUpMenuPositioningItem:nil atLocation:NSMakePoint(x, y) inView:self];
  [self highlight:NO];
}

- (void)mouseDown:(NSEvent*)event { [self performClick:self]; }

- (void)keyDown:(NSEvent*)event {
  if (event.keyCode == 49 || event.keyCode == 125 || event.keyCode == 126) {
    [self performClick:self];
    return;
  }
  [super keyDown:event];
}

- (void)drawRect:(NSRect)dirty {
  NSRect row = self.bounds;
  CGFloat center = NSMidY(row);
  NSRect indicator = NSMakeRect(NSMaxX(row) - 30, center - 10, 20, 20);
  NSRect icon = NSMakeRect(12, center - 8, 16, 16);
  [self.symbol drawInRect:icon fromRect:NSZeroRect operation:NSCompositingOperationSourceOver
                 fraction:1 respectFlipped:YES hints:nil];

  NSDictionary* style = @{NSFontAttributeName:self.font, NSForegroundColorAttributeName:NSColor.labelColor};
  NSString* label = self.accessibilityLabel;
  NSSize size = [label sizeWithAttributes:style];
  NSPoint origin = NSMakePoint(kLabelX, round(center - size.height / 2));
  [label drawAtPoint:origin withAttributes:style];

  CGFloat start = origin.x + ceil(size.width) + 12;
  NSRect value = NSMakeRect(start, 0, MAX(0, NSMinX(indicator) - 10 - start), NSHeight(row));
  [self.cell drawWithFrame:value inView:self];

  CGFloat strength = self.highlighted ? 0.16 : 0.08;
  [[NSColor.labelColor colorWithAlphaComponent:strength] setFill];
  [[NSBezierPath bezierPathWithOvalInRect:indicator] fill];
  [self.chevrons drawInRect:NSInsetRect(indicator, 4, 4) fromRect:NSZeroRect
                  operation:NSCompositingOperationSourceOver fraction:self.enabled ? 1 : 0.35
             respectFlipped:YES hints:nil];
  if (self.hasDivider) DrawRowDivider(self, self.isFlipped ? NSMaxY(row) : NSMinY(row));
}
@end

static NSBox* SettingsGroup(CGFloat width, CGFloat height) {
  NSBox* group = [[NSBox alloc] initWithFrame:NSMakeRect(0, 0, width, height)];
  group.boxType = NSBoxCustom;
  group.titlePosition = NSNoTitle;
  group.contentViewMargins = NSZeroSize;
  group.borderWidth = 0;
  group.cornerRadius = 12;
  group.fillColor = [NSColor.labelColor colorWithAlphaComponent:0.04];
  return group;
}

// Reflect the current app appearance, including a system change before the
// first manual toggle. Updating the state here doesn't send a control action.
@interface NopinDarkModeSwitch : NSSwitch
- (void)syncAppearance;
@end
@implementation NopinDarkModeSwitch
- (void)syncAppearance {
  NSAppearanceName match = [self.effectiveAppearance bestMatchFromAppearancesWithNames:
      @[NSAppearanceNameAqua, NSAppearanceNameDarkAqua]];
  self.state = [match isEqual:NSAppearanceNameDarkAqua] ? NSControlStateValueOn : NSControlStateValueOff;
}
- (void)viewDidChangeEffectiveAppearance {
  [super viewDidChangeEffectiveAppearance];
  [self syncAppearance];
}
@end

// Borderless editors have no bezel padding. Give the system focus ring its
// own inset without moving the text baseline or changing the field editor.
static void DrawEditorMask(NSRect bounds) {
  [[NSBezierPath bezierPathWithRoundedRect:bounds xRadius:7 yRadius:7] fill];
}

@interface NopinCredentialField : NSSecureTextField
@end
@implementation NopinCredentialField
- (NSRect)focusRingMaskBounds { return NSInsetRect(self.bounds, -4, -4); }
- (void)drawFocusRingMask { DrawEditorMask(self.focusRingMaskBounds); }
@end

@interface NopinTextField : NSTextField
@end
@implementation NopinTextField
- (NSRect)focusRingMaskBounds { return NSInsetRect(self.bounds, -4, -4); }
- (void)drawFocusRingMask { DrawEditorMask(self.focusRingMaskBounds); }
@end

// Labels and whitespace focus the editor too. Leave text selection, the
// insertion point and the accessory buttons to their respective controls.
@interface NopinConnectionRows : NSView
@end
@implementation NopinConnectionRows
- (void)drawRect:(NSRect)dirty { DrawRowDivider(self, NSMidY(self.bounds)); }

- (NSView*)hitTest:(NSPoint)point {
  NSView* hit = [super hitTest:point];
  if ([hit isKindOfClass:NSImageView.class] ||
      ([hit isKindOfClass:NSTextField.class] && ![(NSTextField*)hit isEditable])) return self;
  return hit;
}

- (void)mouseDown:(NSEvent*)event {
  CGFloat y = [self convertPoint:event.locationInWindow fromView:nil].y;
  for (NSView* view in self.subviews) {
    if (![view isKindOfClass:NSTextField.class] || view.hidden) continue;
    NSTextField* field = (NSTextField*)view;
    if (field.editable && field.enabled && fabs(y - NSMidY(field.frame)) < kEditorHeight / 2) {
      [self.window makeFirstResponder:field];
      return;
    }
  }
}
@end

static NSArray<NSString*>* MappingKeys() {
  return @[@"textPropertyId", @"statusPropertyId", @"timePropertyId"];
}

@interface NopinSettings : NSObject <NSWindowDelegate>
@property(nonatomic, weak) NSView* host;
@property(nonatomic, copy) void (^send)(NSDictionary*, BOOL);
@property(nonatomic, strong) NSPanel* panel;
@property(nonatomic, strong) NSView* content;
@property(nonatomic, strong) NopinSettingsBacking* fill;
@property(nonatomic, strong) NSView* glass;
@property(nonatomic, strong) NopinTabLens* tabLens;
@property(nonatomic, strong) NSArray<NSButton*>* tabs;
@property(nonatomic, strong) NSView* connection;
@property(nonatomic, strong) NSView* mapping;
@property(nonatomic, strong) NSSecureTextField* token;
@property(nonatomic, strong) NSTextField* url;
@property(nonatomic, strong) NSTextField* revealed;
@property(nonatomic, strong) NSButton* reveal;
@property(nonatomic, strong) NSButton* tokenCopyButton;
@property(nonatomic, strong) NSButton* disconnect;
@property(nonatomic, strong) NopinDarkModeSwitch* darkMode;
@property(nonatomic, strong) NSTextField* darkModeLabel;
@property(nonatomic, strong) NSButton* primary;
@property(nonatomic, strong) NSButton* cancel;
@property(nonatomic, strong) NSTextField* message;
@property(nonatomic, strong) NSArray<NSPopUpButton*>* fields;
@property(nonatomic) BOOL configured;
@property(nonatomic) BOOL busy;
@property(nonatomic) BOOL loaded;
@property(nonatomic) BOOL saving;
@end

// Like the task bar, only the current selection can be dragged. Leave other
// clicks, key equivalents and accessibility activation to NSButton.
@interface NopinSettingsTab : NSButton
@end

@implementation NopinSettingsTab {
  CGFloat _startX;
  BOOL _dragging;
}

- (void)keyDown:(NSEvent*)event {
  // Only handle arrows when a tab has focus. Editors keep their cursor keys.
  if (self.enabled && (event.keyCode == 123 || event.keyCode == 124) &&
      !(event.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagControl |
                               NSEventModifierFlagOption | NSEventModifierFlagShift))) {
    NopinSettings* settings = self.target;
    NSButton* next = self == settings.tabs.firstObject ? settings.tabs.lastObject : settings.tabs.firstObject;
    if (next.enabled) {
      [self.window makeFirstResponder:next];
      [next sendAction:next.action to:next.target];
    }
    return;
  }
  [super keyDown:event];
}

- (void)mouseDown:(NSEvent*)event {
  if (!self.enabled) return;
  if (self.state != NSControlStateValueOn) {
    [super mouseDown:event];
    return;
  }
  _startX = event.locationInWindow.x;
  _dragging = NO;
}

- (void)mouseDragged:(NSEvent*)event {
  if (!self.enabled || self.state != NSControlStateValueOn) return;
  CGFloat dx = event.locationInWindow.x - _startX;
  if (!_dragging && fabs(dx) < 4) return;
  _dragging = YES;
  NopinSettings* settings = self.target;
  NSRect rect = self.frame;
  rect.origin.x = MAX(NSMinX(settings.tabs.firstObject.frame),
                      MIN(NSMinX(settings.tabs.lastObject.frame), NSMinX(rect) + dx));
  [settings.tabLens moveTo:rect animate:NO];
}

- (void)mouseUp:(NSEvent*)event {
  if (!_dragging) return;
  _dragging = NO;
  NopinSettings* settings = self.target;
  CGFloat x = [self.superview convertPoint:event.locationInWindow fromView:nil].x;
  NSButton* nearest = x < NSMidX(self.superview.bounds) ? settings.tabs.firstObject : settings.tabs.lastObject;
  if (nearest != self && nearest.enabled) {
    [nearest sendAction:nearest.action to:nearest.target];
  } else {
    [settings.tabLens moveTo:self.frame animate:YES];
  }
}
@end

@implementation NopinSettings

- (void)finish:(NSString*)result {
  if (!self.send) return;
  void (^send)(NSDictionary*, BOOL) = self.send;
  self.send = nil;
  [self.tabLens invalidate];
  [NSNotificationCenter.defaultCenter removeObserver:self];
  [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self];
  self.panel.delegate = nil;
  [self.panel makeFirstResponder:nil];
  self.token.stringValue = @"";
  self.revealed.stringValue = @"";
  DismissTaskPanel(self.content);
  NSWindow* parent = self.panel.sheetParent;
  if (parent) [parent endSheet:self.panel];
  [self.panel orderOut:nil];
  send(@{@"action":result}, YES);
  objc_setAssociatedObject(self.host, &kSettings, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

- (void)cancel:(id)sender { if (!self.saving) [self finish:@"close"]; }
- (void)parentClosed:(NSNotification*)note { [self finish:@"close"]; }
- (BOOL)windowShouldClose:(NSWindow*)sender { [self cancel:nil]; return NO; }

- (void)adjustBackground:(id)sender {
  BOOL reduced = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency;
  // Match the former slider at 100%, unless macOS requests a solid backdrop.
  self.glass.alphaValue = reduced ? 1 : 0.40;
  self.fill.reduceTransparency = reduced;
  self.fill.needsDisplay = YES;
}

// Size both tabs to the taller layout so the sheet and footer stay still.
- (void)fitToContents {
  NSView* rail = self.tabs.firstObject.superview;
  NSView* group = self.mapping.hidden ? self.connection : self.mapping;
  CGFloat width = NSWidth(group.frame);
  CGFloat rowHeight = MAX(NSHeight(self.disconnect.frame), NSHeight(self.darkMode.frame));
  CGFloat bodyHeight = MAX(NSHeight(self.mapping.frame),
                           NSHeight(self.connection.frame) + kSectionGap + rowHeight);
  CGFloat y = NSMaxY(self.primary.frame) + kSectionGap;
  BOOL mapping = !self.mapping.hidden;
  self.disconnect.hidden = mapping || !self.configured;
  self.darkMode.hidden = self.darkModeLabel.hidden = mapping;
  if (!mapping) {
    CGFloat mid = y + rowHeight / 2;
    [self.disconnect setFrameOrigin:NSMakePoint(kInset, mid - NSHeight(self.disconnect.frame) / 2)];
    CGFloat switchX = kInset + width - NSWidth(self.darkMode.frame);
    [self.darkMode setFrameOrigin:NSMakePoint(switchX, mid - NSHeight(self.darkMode.frame) / 2)];
    NSSize label = self.darkModeLabel.frame.size;
    CGFloat labelX = self.configured ? switchX - 8 - label.width : kInset;
    [self.darkModeLabel setFrameOrigin:NSMakePoint(labelX, mid - label.height / 2)];
  }
  y += bodyHeight - NSHeight(group.frame);
  self.message.hidden = !self.message.stringValue.length;
  if (!self.message.hidden) {
    CGFloat height = MAX(16, ceil(self.message.intrinsicContentSize.height));
    self.message.frame = NSMakeRect(kInset, y, width, height);
    y += height + 12;
  }
  [group setFrameOrigin:NSMakePoint(kInset, y)];
  [rail setFrameOrigin:NSMakePoint(kInset, NSMaxY(group.frame) + 14)];
  CGFloat height = NSMaxY(rail.frame) + 16;
  if (height != NSHeight(self.content.bounds)) {
    [self.panel setContentSize:NSMakeSize(NSWidth(self.content.bounds), height)];
  }
}

- (void)showMessage:(NSString*)message error:(BOOL)error {
  self.message.stringValue = message ?: @"";
  self.message.textColor = error ? NSColor.systemRedColor : NSColor.secondaryLabelColor;
  self.message.toolTip = message;
  [self fitToContents];
}

- (void)refreshButtons {
  BOOL mapping = !self.mapping.hidden;
  // Loading field names must not block a quick return to Connection.
  for (NSButton* tab in self.tabs) tab.enabled = !self.saving;
  self.cancel.enabled = !self.saving;
  self.token.enabled = self.url.enabled = self.revealed.enabled = !self.saving;
  self.reveal.enabled = self.tokenCopyButton.enabled = !self.saving;
  self.disconnect.enabled = !self.busy;
  for (NSPopUpButton* field in self.fields) field.enabled = !self.saving && field.numberOfItems > 1;
  if (self.saving) self.primary.title = @"Saving…";
  else if (mapping && self.busy) self.primary.title = @"Loading…";
  else if (mapping) self.primary.title = self.loaded || !self.configured ? @"Save Mapping" : @"Retry";
  else self.primary.title = @"Save & Verify";
  self.primary.enabled = !self.busy && (!mapping || self.configured);
  if (mapping && self.loaded) {
    for (NSPopUpButton* field in self.fields) {
      if (!field.selectedItem.representedObject) self.primary.enabled = NO;
    }
  }
}

- (void)fieldChanged:(NSPopUpButton*)sender {
  sender.toolTip = sender.titleOfSelectedItem;
  [self refreshButtons];
}

- (void)request:(NSDictionary*)event {
  if (self.busy || !self.send) return;
  self.busy = YES;
  self.saving = ![event[@"action"] isEqual:@"schema"];
  [self refreshButtons];
  self.send(event, NO);
}

- (void)selectTab:(NSButton*)sender {
  BOOL mapping = sender == self.tabs.lastObject;
  for (NSButton* tab in self.tabs) {
    tab.state = tab == sender ? NSControlStateValueOn : NSControlStateValueOff;
    tab.attributedTitle = [[NSAttributedString alloc] initWithString:tab.title attributes:@{
      NSFontAttributeName:tab.font,
      NSForegroundColorAttributeName:tab == sender ? NSColor.labelColor : NSColor.secondaryLabelColor
    }];
  }
  [self.tabLens moveTo:sender.frame animate:self.panel.visible];
  self.mapping.hidden = !mapping;
  self.connection.hidden = mapping;
  if (mapping) {
    [self showMessage:self.configured ? nil : @"Save and verify your connection first." error:NO];
    if (self.configured && !self.loaded && !self.busy) {
      [self request:@{@"action":@"schema"}];
      return;
    }
  } else {
    [self showMessage:self.configured ? nil : @"Paste the link to your Notion database." error:NO];
  }
  [self refreshButtons];
}

- (void)save:(id)sender {
  if (self.busy) return;
  if (!self.mapping.hidden) {
    if (!self.loaded) { [self request:@{@"action":@"schema"}]; return; }
    NSMutableDictionary* values = [NSMutableDictionary dictionary];
    for (NSUInteger i = 0; i < self.fields.count; ++i) {
      NSString* value = self.fields[i].selectedItem.representedObject;
      if (!value) return;
      values[MappingKeys()[i]] = value;
    }
    [self request:@{@"action":@"mapping", @"mapping":values}];
    return;
  }
  NSCharacterSet* spaces = NSCharacterSet.whitespaceAndNewlineCharacterSet;
  NSString* token = [(self.token.hidden ? self.revealed : self.token).stringValue stringByTrimmingCharactersInSet:spaces];
  NSString* url = [self.url.stringValue stringByTrimmingCharactersInSet:spaces];
  if (!token.length || !url.length) {
    [self showMessage:!token.length ? @"Enter a Notion token." : @"Enter the database URL." error:YES];
    [self.panel makeFirstResponder:!token.length ? (self.token.hidden ? self.revealed : self.token) : self.url];
    return;
  }
  [self request:@{@"action":@"verify", @"token":token, @"databaseUrl":url}];
}

- (void)toggleDarkMode:(NSSwitch*)sender {
  if (self.send) self.send(@{@"action":@"appearance", @"darkMode":@(sender.state == NSControlStateValueOn)}, NO);
}

- (void)update:(NSDictionary*)response {
  NSString* action = response[@"action"];
  if ([action isEqual:@"appearance"]) {
    [self.darkMode syncAppearance];
    [self showMessage:response[@"error"] error:YES];
    return;
  }
  self.saving = self.busy = NO;
  if (response[@"error"] && [action isEqual:@"schema"] && self.mapping.hidden) {
    [self refreshButtons];
    return;
  } else if (response[@"error"]) {
    [self showMessage:response[@"error"] error:YES];
  } else if ([action isEqual:@"verify"]) {
    self.token.stringValue = self.revealed.stringValue = @"";
    self.token.hidden = NO;
    self.revealed.hidden = YES;
    self.reveal.image = NopinSymbol(@"eye", @"Show token");
    self.reveal.toolTip = @"Show token";
    self.token.placeholderString = self.revealed.placeholderString = @"Saved securely";
    self.token.toolTip = self.revealed.toolTip = @"Re-enter your token to change the connection.";
    self.configured = YES;
    self.loaded = NO;
    [self selectTab:self.tabs.lastObject];
  } else if ([action isEqual:@"schema"]) {
    BOOL missing = NO;
    for (NSUInteger i = 0; i < self.fields.count; ++i) {
      NSPopUpButton* field = self.fields[i];
      [field removeAllItems];
      [field addItemWithTitle:@"Choose a field"];
      for (NSDictionary* option in response[@"fields"][MappingKeys()[i]]) {
        NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:option[@"name"] action:nil keyEquivalent:@""];
        item.representedObject = option[@"id"];
        [field.menu addItem:item];
        if ([option[@"selected"] boolValue]) [field selectItem:item];
      }
      if (field.numberOfItems == 1) {
        missing = YES;
        [field itemAtIndex:0].title = @"No matching field";
      }
      field.toolTip = field.titleOfSelectedItem;
    }
    self.loaded = !missing;
    if (!self.mapping.hidden)
      [self showMessage:missing ? @"Add the missing fields in Notion, then retry." : @"" error:missing];
  } else if ([action isEqual:@"mapping"] || [action isEqual:@"disconnect"]) {
    [self finish:@"close"];
    return;
  }
  [self refreshButtons];
}

- (void)confirm:(id)sender {
  if (self.busy) return;
  __weak NopinSettings* weakSelf = self;
  PresentTaskPanel(self.content, @{@"kind":@"disconnect"}, ^(NSString* result) {
    if ([result isEqual:@"disconnect"]) [weakSelf request:@{@"action":@"disconnect"}];
  });
}

- (void)toggleToken:(id)sender {
  NSTextField* current = self.token.hidden ? self.revealed : self.token;
  NSTextField* next = self.token.hidden ? self.token : self.revealed;
  [self.panel makeFirstResponder:nil];
  next.stringValue = current.stringValue;
  current.stringValue = @"";
  current.hidden = YES;
  next.hidden = NO;
  self.reveal.image = NopinSymbol(self.token.hidden ? @"eye.slash" : @"eye",
                                  self.token.hidden ? @"Hide token" : @"Show token");
  self.reveal.toolTip = self.token.hidden ? @"Hide token" : @"Show token";
  [self.panel makeFirstResponder:next];
}

- (void)copyValue:(id)sender {
  NSString* value = (self.token.hidden ? self.revealed : self.token).stringValue;
  if (!value.length) return;
  [NSPasteboard.generalPasteboard clearContents];
  [NSPasteboard.generalPasteboard setString:value forType:NSPasteboardTypeString];
  [self showMessage:@"Token copied." error:NO];
}

- (NSButton*)symbol:(NSString*)symbol label:(NSString*)label x:(CGFloat)x action:(SEL)action {
  NSButton* button = [NSButton buttonWithImage:NopinSymbol(symbol, label)
                                        target:self action:action];
  button.bezelStyle = NSBezelStylePush;
  button.controlSize = NSControlSizeLarge;
  button.showsBorderOnlyWhileMouseInside = YES;
  button.toolTip = label;
  button.frame = NSMakeRect(x, 1.5 * kEditorHeight - 14, 28, 28);
  [self.token.superview addSubview:button];
  return button;
}

- (void)addConnectionWithWidth:(CGFloat)width editorStart:(CGFloat)start url:(NSString*)url {
  NSBox* group = SettingsGroup(width, 2 * kEditorHeight);
  self.connection = group;
  NSView* rows = [[NopinConnectionRows alloc] initWithFrame:group.bounds];
  group.contentView = rows;
  [self.content addSubview:group];
  for (NSInteger i = 0; i < 2; i++) {
    CGFloat center = (1.5 - i) * kEditorHeight;
    NSImageView* icon = [NSImageView imageViewWithImage:
        NopinSymbol(i ? @"link" : @"key", nil, NSColor.secondaryLabelColor)];
    icon.frame = NSMakeRect(12, center - 8, 16, 16);
    [icon setAccessibilityElement:NO];
    [rows addSubview:icon];
    NSTextField* label = [NSTextField labelWithString:i ? @"Database URL" : @"Notion Token"];
    label.font = [NSFont systemFontOfSize:13];
    label.frame = NSMakeRect(kLabelX - 2, center - 8, start - kLabelX - 4, 16);
    [rows addSubview:label];
  }
  self.token = [NopinCredentialField new];
  self.revealed = [NopinTextField new];
  self.revealed.hidden = YES;
  self.url = [NopinTextField new];
  self.url.stringValue = url ?: @"";
  for (NSTextField* field in @[self.token, self.revealed, self.url]) {
    BOOL isURL = field == self.url;
    field.placeholderString = isURL ? @"https://www.notion.so/…" :
        (self.configured ? @"Saved securely" : @"Enter token");
    field.accessibilityLabel = isURL ? @"Database URL" : @"Notion Token";
    if (!isURL && self.configured) field.toolTip = @"Re-enter your token to change the connection.";
    field.bezeled = NO;
    field.bordered = NO;
    field.drawsBackground = NO;
    field.font = [NSFont systemFontOfSize:13];
    field.alignment = NSTextAlignmentRight;
    field.usesSingleLineMode = YES;
    field.lineBreakMode = NSLineBreakByTruncatingTail;
    field.automaticTextCompletionEnabled = NO;
    [rows addSubview:field];
    CGFloat center = (isURL ? 0.5 : 1.5) * kEditorHeight;
    CGFloat height = field.intrinsicContentSize.height;
    CGFloat end = width - (isURL ? 10 : kTokenAccessories);
    field.frame = NSMakeRect(start, center - height / 2, end - start, height);
  }
  self.reveal = [self symbol:@"eye" label:@"Show token" x:width - 64 action:@selector(toggleToken:)];
  self.tokenCopyButton = [self symbol:@"doc.on.doc" label:@"Copy token" x:width - 34 action:@selector(copyValue:)];
}

- (void)addTabsInFrame:(NSRect)frame {
  NSView* rail = [[NSView alloc] initWithFrame:frame];
  [self.content addSubview:rail];
  self.tabLens = [NopinTabLens new];
  self.tabLens.surface.identifier = @"nopin-settings-lens";
  [rail addSubview:self.tabLens.surface];

  // A single lens moves underneath the stationary, borderless labels.
  self.tabs = @[[NopinSettingsTab buttonWithTitle:@"Connection" target:self action:@selector(selectTab:)],
                [NopinSettingsTab buttonWithTitle:@"Field Mapping" target:self action:@selector(selectTab:)]];
  NSRect row = NSInsetRect(rail.bounds, 4, 4);
  CGFloat tabWidth = NSWidth(row) / self.tabs.count;
  for (NSUInteger i = 0; i < self.tabs.count; ++i) {
    NSButton* tab = self.tabs[i];
    [tab setButtonType:NSButtonTypePushOnPushOff];
    tab.bordered = NO;
    tab.font = [NSFont systemFontOfSize:13 weight:NSFontWeightMedium];
    ((NSButtonCell*)tab.cell).showsStateBy = NSNoCellMask;
    tab.frame = NSMakeRect(NSMinX(row) + i * tabWidth, NSMinY(row), tabWidth, NSHeight(row));
    [rail addSubview:tab];
  }
}

- (void)addMappingWithWidth:(CGFloat)width {
  NSArray* names = @[@"Task title", @"Status", @"Date"];
  NSArray* symbols = @[@"text.alignleft", @"circle.dashed", @"calendar"];
  NSBox* group = SettingsGroup(width, names.count * kPickerHeight);
  CGFloat height = NSHeight(group.bounds);
  self.mapping = group;
  [self.content addSubview:group];

  NSImage* arrows = NopinSymbol(@"chevron.up.chevron.down", nil, NSColor.labelColor);
  NSMutableArray* fields = [NSMutableArray array];
  for (NSUInteger i = 0; i < names.count; ++i) {
    CGFloat y = height - (i + 1) * kPickerHeight;
    NSRect row = NSMakeRect(0, y, width, kPickerHeight);
    NopinMappingField* field = [[NopinMappingField alloc] initWithFrame:row pullsDown:NO];
    field.accessibilityLabel = names[i];
    field.symbol = NopinSymbol(symbols[i], nil, NSColor.secondaryLabelColor);
    field.chevrons = arrows;
    field.hasDivider = i + 1 < names.count;
    field.font = [NSFont systemFontOfSize:13];
    field.alignment = NSTextAlignmentRight;
    field.lineBreakMode = NSLineBreakByTruncatingTail;
    field.bordered = NO;
    ((NSPopUpButtonCell*)field.cell).arrowPosition = NSPopUpNoArrow;
    [field addItemWithTitle:@"Choose a field"];
    field.target = self;
    field.action = @selector(fieldChanged:);
    [group.contentView addSubview:field];
    [fields addObject:field];
  }
  self.fields = fields;
}

- (void)open:(NSDictionary*)initial {
  NSWindow* parent = self.host.window;
  if (!parent || parent.attachedSheet) { [self finish:@"unavailable"]; return; }
  self.configured = [initial[@"configured"] boolValue];
  self.cancel = [NSButton buttonWithTitle:@"Cancel" target:self action:@selector(cancel:)];
  self.cancel.keyEquivalent = @"\033";
  self.primary = [NSButton buttonWithTitle:@"Save & Verify" target:self action:@selector(save:)];
  self.primary.keyEquivalent = @"\r";
  self.disconnect = [NSButton buttonWithTitle:@"Disconnect Notion" target:self action:@selector(confirm:)];
  self.disconnect.hasDestructiveAction = YES;
  self.darkMode = [NopinDarkModeSwitch new];
  self.darkMode.target = self;
  self.darkMode.action = @selector(toggleDarkMode:);
  self.darkMode.accessibilityLabel = @"Dark Mode";
  [self.darkMode sizeToFit];
  self.darkModeLabel = [NSTextField labelWithString:@"Dark Mode"];
  [self.darkModeLabel sizeToFit];
  [self.darkModeLabel setAccessibilityElement:NO];
  for (NSButton* action in @[self.disconnect, self.cancel, self.primary]) {
    action.controlSize = NSControlSizeLarge;
    [action sizeToFit];
  }
  // Measure both normal titles so loading, retrying and switching tabs won't
  // shift Cancel under the pointer.
  self.primary.title = @"Save Mapping";
  NSSize size = self.primary.frame.size;
  size.width = MAX(size.width, self.primary.intrinsicContentSize.width);
  [self.primary setFrameSize:size];
  // Measure the labels and placeholder, never the user's URL or secret.
  CGFloat start = kLabelX + MAX(LabelWidth(@"Notion Token"), LabelWidth(@"Database URL")) + 12;
  CGFloat fieldWidth = start + LabelWidth(@"Saved securely") + 14 + kTokenAccessories;
  CGFloat options = NSWidth(self.disconnect.frame) + 24 + NSWidth(self.darkModeLabel.frame) + 8 +
                    NSWidth(self.darkMode.frame);
  CGFloat actions = NSWidth(self.cancel.frame) + 8 + size.width;
  CGFloat width = ceil(MAX(fieldWidth, MAX(actions, options)) / 2) * 2;
  [self.primary setFrameOrigin:NSMakePoint(kInset + width - size.width, 20)];
  [self.cancel setFrameOrigin:NSMakePoint(NSMinX(self.primary.frame) - 8 - NSWidth(self.cancel.frame), 20)];

  NSRect frame = NSMakeRect(0, 0, width + 2 * kInset, NSMaxY(self.primary.frame));
  NSPanel* panel = [[NSPanel alloc] initWithContentRect:frame styleMask:NSWindowStyleMaskTitled
                                               backing:NSBackingStoreBuffered defer:NO];
  self.panel = panel;
  panel.delegate = self;
  panel.title = @"Settings";
  panel.releasedWhenClosed = NO;
  panel.hidesOnDeactivate = NO;
  panel.opaque = NO;
  panel.backgroundColor = NSColor.clearColor;
  NSView* glass = NopinNewGlassView();
  self.content = [[NSView alloc] initWithFrame:frame];
  panel.contentView = self.content;
  self.content.wantsLayer = YES;
  if (glass) {
    glass.frame = frame;
    [glass setValue:@1 forKey:@"style"];  // NSGlassEffectView.Style.clear
    [glass setValue:@18 forKey:@"cornerRadius"];
    self.glass = glass;
  } else {
    NSVisualEffectView* material = [[NSVisualEffectView alloc] initWithFrame:frame];
    material.material = NSVisualEffectMaterialSheet;
    material.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    self.glass = material;
  }
  [self.content addSubview:self.glass];
  self.fill = [[NopinSettingsBacking alloc] initWithFrame:frame];
  [self.content addSubview:self.fill];
  self.glass.autoresizingMask = self.fill.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [self addTabsInFrame:NSMakeRect(kInset, 0, width, 40)];
  [self addConnectionWithWidth:width editorStart:start url:initial[@"url"]];
  [self addMappingWithWidth:width];

  self.message = [NSTextField wrappingLabelWithString:@""];
  self.message.font = [NSFont systemFontOfSize:12];
  self.message.preferredMaxLayoutWidth = width;
  self.message.maximumNumberOfLines = 5;
  [self.content addSubview:self.message];
  [self adjustBackground:nil];
  [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self selector:@selector(adjustBackground:)
      name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification object:nil];
  for (NSView* control in @[self.disconnect, self.darkModeLabel, self.darkMode, self.cancel, self.primary])
    [self.content addSubview:control];
  [self.darkMode syncAppearance];
  panel.defaultButtonCell = (NSButtonCell*)self.primary.cell;
  [self selectTab:self.tabs.firstObject];
  if (!self.configured) panel.initialFirstResponder = self.token;
  [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(parentClosed:)
      name:NSWindowWillCloseNotification object:parent];
  __weak NopinSettings* weakSelf = self;
  [parent beginSheet:panel completionHandler:^(NSModalResponse result) { [weakSelf finish:@"close"]; }];
  if (self.configured) [panel makeFirstResponder:nil];
}
@end

void ShowSettings(NSView* host, NSDictionary* initial, void (^send)(NSDictionary*, BOOL)) {
  if (objc_getAssociatedObject(host, &kSettings)) { send(@{@"action":@"close"}, YES); return; }
  NopinSettings* settings = [NopinSettings new];
  settings.host = host;
  settings.send = send;
  objc_setAssociatedObject(host, &kSettings, settings, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  @try { [settings open:initial]; }
  @catch (NSException*) { [settings finish:@"unavailable"]; }
}

void UpdateSettings(NSView* host, NSDictionary* response) {
  NopinSettings* settings = objc_getAssociatedObject(host, &kSettings);
  [settings update:response];
}

void CloseSettings(NSView* host) {
  NopinSettings* settings = objc_getAssociatedObject(host, &kSettings);
  [settings finish:@"close"];
}
