#import "calendar.h"
#import "symbol.h"

namespace {
constexpr CGFloat inset = 14, column = 36, row = 34;
constexpr CGFloat width = 2 * inset + 7 * column;
constexpr CGFloat gridTop = 68, footerHeight = 44;

NSString* DayString(NSCalendar* calendar, NSDate* date) {
  NSDateComponents* parts = [calendar components:NSCalendarUnitYear | NSCalendarUnitMonth | NSCalendarUnitDay
                                      fromDate:date];
  return [NSString stringWithFormat:@"%04ld-%02ld-%02ld", (long)parts.year, (long)parts.month, (long)parts.day];
}
}

// Keep native button activation and accessibility. Draw the selection inside
// the hit area so the space between neighboring circles is clickable too.
@interface NopinDayButton : NSButton
@property(nonatomic) BOOL outsideMonth;
@property(nonatomic) BOOL today;
@property(nonatomic) BOOL cursor;
@end

@implementation NopinDayButton {
  BOOL _hover;
}
- (instancetype)initWithFrame:(NSRect)frame {
  if ((self = [super initWithFrame:frame])) {
    self.bordered = NO;
    [self setButtonType:NSButtonTypeMomentaryChange];
    [self addTrackingArea:[[NSTrackingArea alloc] initWithRect:NSZeroRect
        options:NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp | NSTrackingInVisibleRect
        owner:self userInfo:nil]];
  }
  return self;
}
- (BOOL)acceptsFirstResponder { return NO; } // A single arrow-key stop for the whole month.
- (void)mouseEntered:(NSEvent*)event { _hover = YES; self.needsDisplay = YES; }
- (void)mouseExited:(NSEvent*)event { _hover = NO; self.needsDisplay = YES; }
- (void)drawRect:(NSRect)dirty {
  BOOL selected = self.state == NSControlStateValueOn;
  BOOL focus = self.cursor && self.window.firstResponder == self.superview;
  NSRect circle = NSInsetRect(self.bounds, (column - 30) / 2, (row - 30) / 2);
  NSColor* ink = self.outsideMonth ? NSColor.tertiaryLabelColor : NSColor.labelColor;
  if (selected || _hover || self.highlighted) {
    NSColor* fill = selected ? NSColor.controlAccentColor :
        [NSColor.labelColor colorWithAlphaComponent:self.highlighted ? 0.15 : 0.08];
    [fill setFill];
    [[NSBezierPath bezierPathWithOvalInRect:circle] fill];
  }
  if (selected) ink = NSColor.alternateSelectedControlTextColor;
  else if (self.today) ink = NSColor.controlAccentColor;
  if (focus || (self.today && !selected)) {
    NSBezierPath* outline = [NSBezierPath bezierPathWithOvalInRect:focus ? NSInsetRect(circle,-1,-1) : circle];
    outline.lineWidth = focus ? 2 : 1;
    [(focus ? NSColor.keyboardFocusIndicatorColor : NSColor.controlAccentColor) setStroke];
    [outline stroke];
  }
  NSFont* font = [NSFont monospacedDigitSystemFontOfSize:14 weight:
      selected || self.today ? NSFontWeightSemibold : NSFontWeightRegular];
  NSDictionary* style = @{NSFontAttributeName:font, NSForegroundColorAttributeName:ink};
  NSSize size = [self.title sizeWithAttributes:style];
  [self.title drawAtPoint:NSMakePoint(round((column-size.width)/2), round((row-size.height)/2))
          withAttributes:style];
}
@end

@implementation NopinCalendar {
  NSCalendar* _calendar;
  NSDateFormatter* _monthFormat;
  NSDateFormatter* _dayFormat;
  NSDate* _cursor;
  NSString* _selected;
  NSTextField* _month;
  NSBox* _divider;
  NSButton* _todayButton;
  NSButton* _clearButton;
  NSArray<NopinDayButton*>* _days;
  void (^_complete)(NSString*);
}
- (BOOL)isFlipped { return YES; }
- (BOOL)acceptsFirstResponder { return YES; }

- (NSButton*)action:(SEL)action title:(NSString*)title identifier:(NSString*)identifier frame:(NSRect)frame {
  NSButton* button = [NSButton buttonWithTitle:title target:self action:action];
  button.identifier = identifier;
  button.bezelStyle = NSBezelStyleInline;
  button.bordered = NO;
  button.font = [NSFont systemFontOfSize:13 weight:NSFontWeightMedium];
  button.frame = frame;
  [button setAccessibilityLabel:title];
  [self addSubview:button];
  return button;
}

- (instancetype)initWithDay:(NSString*)day complete:(void (^)(NSString*))complete {
  if (!(self = [super initWithFrame:NSMakeRect(0, 0, width, gridTop)])) return nil;
  _complete = [complete copy];
  _selected = [day copy];
  NSLocale* locale = NSLocale.currentLocale;
  BOOL chinese = [locale.languageCode isEqualToString:@"zh"];
  _calendar = [[NSCalendar alloc] initWithCalendarIdentifier:NSCalendarIdentifierGregorian];
  _calendar.locale = locale;
  _calendar.firstWeekday = NSCalendar.currentCalendar.firstWeekday;
  _calendar.timeZone = NSTimeZone.localTimeZone;
  // Use local civil dates, anchored at noon across daylight-saving changes.
  NSArray<NSString*>* parts = [(day.length ? day : DayString(_calendar, NSDate.date)) componentsSeparatedByString:@"-"];
  _cursor = [_calendar dateWithEra:1 year:parts[0].integerValue month:parts[1].integerValue
                             day:parts[2].integerValue hour:12 minute:0 second:0 nanosecond:0];
  _monthFormat = [NSDateFormatter new];
  _dayFormat = [NSDateFormatter new];
  for (NSDateFormatter* format in @[_monthFormat, _dayFormat]) {
    format.locale = locale;
    format.calendar = _calendar;
    format.timeZone = _calendar.timeZone;
  }
  [_monthFormat setLocalizedDateFormatFromTemplate:@"yMMMM"];
  _dayFormat.dateStyle = NSDateFormatterFullStyle;
  _month = [NSTextField labelWithString:@""];
  _month.font = [NSFont systemFontOfSize:16 weight:NSFontWeightSemibold];
  _month.frame = NSMakeRect(18, 16, width - 102, 22);
  _month.cell.lineBreakMode = NSLineBreakByTruncatingTail;
  [self addSubview:_month];
  for (NSInteger i = 0; i < 2; i++) {
    NSString* label = i ? (chinese ? @"下个月" : @"Next month") : (chinese ? @"上个月" : @"Previous month");
    NSButton* arrow = [self action:@selector(turn:) title:label identifier:i ? @"next" : @"previous"
                            frame:NSMakeRect(width - 78 + 34*i, 10, 32, 32)];
    arrow.tag = i ? 1 : -1;
    arrow.image = NopinSymbol(i ? @"chevron.right" : @"chevron.left", label);
    arrow.imagePosition = NSImageOnly;
  }
  NSArray* names = chinese ? _calendar.veryShortStandaloneWeekdaySymbols : _calendar.shortStandaloneWeekdaySymbols;
  for (NSInteger i = 0; i < 7; i++) {
    NSTextField* name = [NSTextField labelWithString:names[(_calendar.firstWeekday-1+i)%7]];
    name.alignment = NSTextAlignmentCenter;
    name.textColor = NSColor.secondaryLabelColor;
    name.font = [NSFont systemFontOfSize:12 weight:NSFontWeightMedium];
    name.frame = NSMakeRect(inset + column*i, 47, column, 18);
    [self addSubview:name];
  }
  // Reuse the same buttons while paging, hiding weeks outside the month.
  NSMutableArray* buttons = [NSMutableArray array];
  for (NSInteger i = 0; i < 42; i++) {
    NSRect frame = NSMakeRect(inset + column*(i%7), gridTop + row*(i/7), column, row);
    NopinDayButton* dayButton = [[NopinDayButton alloc] initWithFrame:frame];
    dayButton.target = self;
    dayButton.action = @selector(pick:);
    [self addSubview:dayButton];
    [buttons addObject:dayButton];
  }
  _days = buttons;
  _divider = [NSBox new];
  _divider.boxType = NSBoxSeparator;
  [self addSubview:_divider];
  _todayButton = [self action:@selector(today:) title:chinese ? @"今天" : @"Today"
                   identifier:@"today" frame:NSZeroRect];
  _todayButton.contentTintColor = NSColor.controlAccentColor;
  if (day.length) {
    _clearButton = [self action:@selector(clear:) title:chinese ? @"清除日期" : @"Clear Date"
                     identifier:@"clear" frame:NSZeroRect];
    _clearButton.contentTintColor = NSColor.secondaryLabelColor;
  }
  [self refresh:NO];
  return self;
}

- (void)refresh:(BOOL)keyboard {
  _month.stringValue = [_monthFormat stringFromDate:_cursor];
  NSInteger day = [_calendar component:NSCalendarUnitDay fromDate:_cursor];
  NSDate* first = [_calendar dateByAddingUnit:NSCalendarUnitDay value:1-day toDate:_cursor options:0];
  NSInteger start = ([_calendar component:NSCalendarUnitWeekday fromDate:first]+7-_calendar.firstWeekday)%7;
  NSInteger count = [_calendar rangeOfUnit:NSCalendarUnitDay inUnit:NSCalendarUnitMonth forDate:first].length;
  NSInteger weeks = (start + count + 6) / 7;
  CGFloat footer = gridTop + weeks * row + 8;
  NSSize size = NSMakeSize(width, footer + footerHeight);
  if (!NSEqualSizes(self.bounds.size, size)) {
    if (self.popover) self.popover.contentSize = size;
    else [self setFrameSize:size];
    _divider.frame = NSMakeRect(inset, footer, width - 2*inset, 1);
    _todayButton.frame = NSMakeRect(6, footer+6, 56, 30);
    _clearButton.frame = NSMakeRect(width-92, footer+6, 84, 30);
  }
  for (NSInteger i = 0; i < 42; i++) {
    NopinDayButton* button = _days[i];
    button.hidden = i >= weeks * 7;
    if (button.hidden) {
      button.identifier = nil;
      continue;
    }
    NSDate* date = [_calendar dateByAddingUnit:NSCalendarUnitDay value:i-start toDate:first options:0];
    button.identifier = DayString(_calendar, date);
    button.title = @([_calendar component:NSCalendarUnitDay fromDate:date]).stringValue;
    button.outsideMonth = i < start || i >= start + count;
    button.today = [_calendar isDateInToday:date];
    button.cursor = keyboard && i == start + day - 1;
    BOOL selected = [button.identifier isEqual:_selected];
    button.state = selected ? NSControlStateValueOn : NSControlStateValueOff;
    [button setAccessibilityLabel:[_dayFormat stringFromDate:date]];
    [button setAccessibilitySelected:selected];
    button.needsDisplay = YES;
  }
}
- (void)pick:(NSButton*)sender { _complete(sender.identifier); }
- (void)today:(id)sender { _complete(DayString(_calendar, NSDate.date)); }
- (void)clear:(id)sender { _complete(@"clear"); }
- (void)cancelOperation:(id)sender { _complete(@"cancel"); }
- (void)turn:(NSButton*)sender {
  _cursor = [_calendar dateByAddingUnit:NSCalendarUnitMonth value:sender.tag toDate:_cursor options:0];
  [self.window makeFirstResponder:self];
  [self refresh:NO];
}
- (void)keyDown:(NSEvent*)event {
  NSCalendarUnit unit = NSCalendarUnitDay;
  NSInteger delta = 0;
  switch (event.keyCode) {
    case 123: delta = -1; break;
    case 124: delta = 1; break;
    case 125: delta = 7; break;
    case 126: delta = -7; break;
    case 116: unit = NSCalendarUnitMonth; delta = -1; break;
    case 121: unit = NSCalendarUnitMonth; delta = 1; break;
    case 36: case 76: case 49: _complete(DayString(_calendar, _cursor)); return;
    case 53: [self cancelOperation:self]; return;
    default: [super keyDown:event]; return;
  }
  _cursor = [_calendar dateByAddingUnit:unit value:delta toDate:_cursor options:0];
  [self refresh:YES];
}
@end
