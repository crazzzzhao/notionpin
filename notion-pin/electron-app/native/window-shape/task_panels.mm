#import "task_panels.h"
#import "symbol.h"
#import "calendar.h"
#import <objc/runtime.h>

static char kTaskPanel;

static void SetStatusCheckmark(NSMenu* menu, NSMenuItem* item) {
  // Keep the native state for accessibility. An empty, nonzero image hides
  // the default leading check without indenting only the selected row.
  item.state = NSControlStateValueOn;
  item.onStateImage = [[NSImage alloc] initWithSize:NSMakeSize(1, 1)];
  NSFont* font = menu.font;
  NSDictionary* attributes = @{ NSFontAttributeName: font };
  CGFloat widest = 0;
  for (NSMenuItem* option in menu.itemArray) {
    widest = MAX(widest, [option.title sizeWithAttributes:attributes].width);
  }
  // Keep the symbol in the same column for short and long status names.
  NSString* label = item.title;
  NSMutableAttributedString* title =
      [[NSMutableAttributedString alloc] initWithString:label attributes:attributes];
  CGFloat spacing = ceil(widest) - title.size.width + 8;
  [title appendAttributedString:[[NSAttributedString alloc] initWithString:@" "
      attributes:@{ NSFontAttributeName: font, NSKernAttributeName: @(spacing) }]];
  NSTextAttachment* mark = [NSTextAttachment new];
  NSImage* symbol = [NSImage imageWithSystemSymbolName:@"checkmark" accessibilityDescription:nil];
  mark.image = [symbol imageWithSymbolConfiguration:
      [NSImageSymbolConfiguration configurationWithPointSize:font.pointSize weight:NSFontWeightSemibold]];
  [title appendAttributedString:[NSAttributedString attributedStringWithAttachment:mark]];
  item.attributedTitle = title;
  item.accessibilityLabel = label;
}

@interface NopinTaskPanel : NSObject <NSPopoverDelegate>
@property(nonatomic, weak) NSView* host;
@property(nonatomic, copy) void (^complete)(NSString*);
@property(nonatomic, strong) NSPopover* popover;
@property(nonatomic, strong) NSMenu* menu;
@property(nonatomic, strong) NSAlert* alert;
@property(nonatomic, copy) NSString* selection;
@end

@implementation NopinTaskPanel
- (void)finish:(NSString*)result {
  if (!self.complete) return;
  void (^complete)(NSString*) = self.complete;
  self.complete = nil;
  [NSNotificationCenter.defaultCenter removeObserver:self];
  self.popover.delegate = nil;
  [self.popover close];
  [self.menu cancelTracking];
  NSWindow* sheet = self.alert.window;
  if (sheet.sheetParent) [sheet.sheetParent endSheet:sheet returnCode:NSModalResponseCancel];
  objc_setAssociatedObject(self.host, &kTaskPanel, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  complete(result);
}

- (void)cancel:(id)sender { [self finish:@"cancel"]; }
- (void)popoverDidClose:(NSNotification*)notification { [self cancel:nil]; }

- (void)selectStatus:(NSMenuItem*)item {
  self.selection = @(item.tag).stringValue;
}

- (void)showStatuses:(NSDictionary*)request rect:(NSRect)rect {
  self.menu = [[NSMenu alloc] initWithTitle:@"Task status"];
  self.menu.autoenablesItems = NO;
  NSInteger selected = [request[@"selected"] integerValue];
  for (NSString* label in request[@"labels"]) {
    NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:label
                                                 action:@selector(selectStatus:)
                                          keyEquivalent:@""];
    item.target = self;
    item.tag = self.menu.numberOfItems;
    NSString* hex = request[@"colors"][item.tag];
    if (hex.length == 7) {
      unsigned int rgb = 0;
      [[NSScanner scannerWithString:[hex substringFromIndex:1]] scanHexInt:&rgb];
      NSColor* tint = [NSColor colorWithSRGBRed:((rgb >> 16) & 255) / 255.0
                                         green:((rgb >> 8) & 255) / 255.0
                                          blue:(rgb & 255) / 255.0 alpha:1];
      item.image = NopinSymbol(@"circle.fill", nil, tint);
    }
    [self.menu addItem:item];
  }
  self.menu.minimumWidth = NSWidth(rect);
  // Match a pop-up button: open the checked row over the trigger. For an
  // unmapped status there is no row to align, so open below it.
  NSMenuItem* current = selected >= 0 ? [self.menu itemAtIndex:selected] : nil;
  if (current) SetStatusCheckmark(self.menu, current);
  CGFloat top = self.host.isFlipped ? NSMinY(rect) : NSMaxY(rect);
  CGFloat below = self.host.isFlipped ? NSMaxY(rect) + 3 : NSMinY(rect) - 3;
  NSPoint origin = NSMakePoint(NSMinX(rect), current ? top : below);
  // Menu tracking runs a nested event loop. Hold the controller through dismissal.
  [self.menu popUpMenuPositioningItem:current atLocation:origin inView:self.host];
  self.menu = nil;
  [self finish:self.selection ?: @"cancel"];
}

- (void)showCalendar:(NSDictionary*)request rect:(NSRect)rect {
  __weak NopinTaskPanel* weakSelf = self;
  NSViewController* controller = [NSViewController new];
  NopinCalendar* calendar = [[NopinCalendar alloc] initWithDay:request[@"date"] complete:^(NSString* result) {
    [weakSelf finish:result];
  }];
  controller.view = calendar;
  self.popover = [NSPopover new];
  calendar.popover = self.popover;
  self.popover.contentViewController = controller;
  self.popover.contentSize = controller.view.bounds.size;
  self.popover.behavior = NSPopoverBehaviorTransient;
  self.popover.delegate = self;
  self.popover.animates = !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
  [self.popover showRelativeToRect:rect ofView:self.host
                    preferredEdge:self.host.isFlipped ? NSMaxYEdge : NSMinYEdge];
  if (!self.popover.shown) { [self finish:nil]; return; }
  [controller.view.window makeFirstResponder:controller.view];
}

- (void)confirmDisconnect {
  self.alert = [NSAlert new];
  self.alert.messageText = @"Disconnect Notion?";
  self.alert.informativeText = @"This removes the saved token and database connection from Nopin. Your Notion pages stay intact.";
  NSButton* cancel = [self.alert addButtonWithTitle:@"Cancel"];
  NSButton* disconnect = [self.alert addButtonWithTitle:@"Disconnect"];
  disconnect.hasDestructiveAction = YES;
  disconnect.keyEquivalent = @"";
  cancel.keyEquivalent = @"\r";
  __weak NopinTaskPanel* weakSelf = self;
  [self.alert beginSheetModalForWindow:self.host.window completionHandler:^(NSModalResponse response) {
    [weakSelf finish:response == NSAlertSecondButtonReturn ? @"disconnect" : @"cancel"];
  }];
}

- (void)present:(NSDictionary*)request {
  if (!self.complete) return;
  NSWindow* window = self.host.window;
  if (!window || !window.visible || window.attachedSheet) { [self cancel:nil]; return; }
  NSNotificationCenter* center = NSNotificationCenter.defaultCenter;
  [center addObserver:self selector:@selector(cancel:) name:NSWindowWillCloseNotification object:window];
  NSString* kind = request[@"kind"];
  if ([kind isEqual:@"disconnect"]) {
    [self confirmDisconnect];
    return;
  }
  [center addObserver:self selector:@selector(cancel:) name:NSWindowWillStartLiveResizeNotification object:window];
  NSDictionary* anchor = request[@"anchor"];
  NSRect rect = NSMakeRect([anchor[@"x"] doubleValue], [anchor[@"y"] doubleValue],
                           [anchor[@"width"] doubleValue], [anchor[@"height"] doubleValue]);
  if (!self.host.isFlipped) rect.origin.y = NSHeight(self.host.bounds) - NSMaxY(rect);
  if ([kind isEqual:@"status"]) [self showStatuses:request rect:rect];
  else if ([kind isEqual:@"date"]) [self showCalendar:request rect:rect];
  else [self finish:nil];
}
@end

void DismissTaskPanel(NSView* host) {
  NopinTaskPanel* panel = objc_getAssociatedObject(host, &kTaskPanel);
  [panel cancel:nil];
}

void PresentTaskPanel(NSView* host, NSDictionary* request, void (^complete)(NSString*)) {
  if (objc_getAssociatedObject(host, &kTaskPanel)) { complete(@"cancel"); return; }
  NopinTaskPanel* panel = [NopinTaskPanel new];
  panel.host = host;
  panel.complete = complete;
  objc_setAssociatedObject(host, &kTaskPanel, panel, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  // Enter tracking only after unwinding the Node-API and IPC call stacks.
  dispatch_async(dispatch_get_main_queue(), ^{
    @try {
      [panel present:request];
    } @catch (NSException*) {
      [panel finish:nil];
    }
  });
}
