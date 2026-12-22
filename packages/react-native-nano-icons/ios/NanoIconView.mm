#import "NanoIconView.h"
#import "NanoIconFontResolver.h"
#import <CoreText/CoreText.h>
#import <React/RCTConversions.h>
#import <React/RCTFabricComponentsPlugins.h>
#import <react/renderer/components/RNNanoIconsSpec/NanoIconViewComponentDescriptor.h>
#import <react/renderer/components/RNNanoIconsSpec/NanoIconProps.h>
#import "NanoIconInlineBaseline.h"
#include <algorithm>
#include <unordered_map>

using namespace facebook::react;

static CGPathRef NanoIconOutlineForGlyph(CTFontRef font, CGGlyph glyph) {
  static std::unordered_map<CTFontRef, std::unordered_map<CGGlyph, CGPathRef>> outlines;
  auto &fontOutlines = outlines[font];
  auto cached = fontOutlines.find(glyph);
  if (cached != fontOutlines.end()) return cached->second;
  CGPathRef outline = CTFontCreatePathForGlyph(font, glyph, NULL);
  fontOutlines.emplace(glyph, outline);
  return outline;
}

// Icons drawn so far, one image per distinct look. Views that show the same icon
// share it instead of each drawing and holding their own bitmap.
static NSCache<NSData *, UIImage *> *NanoIconImageCache(void) {
  static NSCache<NSData *, UIImage *> *cache;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    cache = [NSCache new];
    cache.totalCostLimit = 4 * 1024 * 1024;
  });
  return cache;
}

static BOOL NanoIconIsOutsideSRGB(CGColorRef color) {
  CGColorSpaceRef space = CGColorGetColorSpace(color);
  if (!CGColorSpaceIsWideGamutRGB(space)) return NO;
  // UIKit colors are in extended sRGB, which only leaves sRGB outside 0...1.
  if (!CFEqual(CGColorSpaceGetName(space) ?: CFSTR(""), kCGColorSpaceExtendedSRGB)) return YES;
  const CGFloat *components = CGColorGetComponents(color);
  return std::any_of(components, components + 3, [](CGFloat value) { return value < 0 || value > 1; });
}

// Forward-declare so the layer subclass can call the display method.
@interface NanoIconView ()
- (void)_resolveFontIfMissing;
- (void)_displayIconInLayer:(CALayer *)layer;
@end

// Lightweight sublayer for inline-in-Text icons. Its frame is shifted so the
// icon can overflow the Yoga frame without a full UIView.
@interface NanoIconDrawingLayer : CALayer
@property (nonatomic, weak) NanoIconView *owner;
@end

@implementation NanoIconDrawingLayer
- (void)display {
  [self.owner _displayIconInLayer:self];
}
@end

static NSHashTable<NanoIconView *> *sNanoIconLiveViews;
static dispatch_once_t sNanoIconLiveViewsOnce;

static void NanoIconTrackLiveView(NanoIconView *view) {
  dispatch_once(&sNanoIconLiveViewsOnce, ^{
    sNanoIconLiveViews = [NSHashTable weakObjectsHashTable];
    [[NSNotificationCenter defaultCenter]
        addObserverForName:(__bridge NSString *)kCTFontManagerRegisteredFontsChangedNotification
                    object:nil
                     queue:[NSOperationQueue mainQueue]
                usingBlock:^(__unused NSNotification *note) {
                  for (NanoIconView *live in [sNanoIconLiveViews allObjects]) {
                    [live _resolveFontIfMissing];
                  }
                }];
  });
  [sNanoIconLiveViews addObject:view];
}

@implementation NanoIconView {
  CTFontRef _font;   // borrowed from the shared resolver cache — do NOT CFRelease
  CTFontRef _outlineFont;
  NSString *_fontFamily;
  CGFloat _fontSize;
  std::vector<CGGlyph> _glyphs;
  // Unresolved layer colors — may be trait-dependent (DynamicColorIOS, PlatformColor).
  NSArray<UIColor *> *_layerColors;
  // _layerColors resolved against the current trait collection.
  std::vector<CGColorRef> _cachedCGColors;
  UIColor *_tintColor;
  CGColorRef _cachedTintCGColor;
  std::vector<bool> _tintable;
  CGFloat _fitScale;
  CGPoint _baselinePosition;
  BOOL _metricsValid;

  // Inline-in-Text detection — resolved once on first layout, cached until reparenting.
  // Standalone icons (vast majority) skip the superview walk entirely after detection.
  BOOL _paragraphResolved;
  UIView * __weak _paragraph;
  CGFloat _baselineOffset;
  BOOL _baselineOffsetValid;

  // Drawing sublayer for inline icons — shifted so the icon can overflow the
  // Yoga frame. Lighter than a UIView (no responder chain, hit testing, or
  // accessibility). Standalone icons use the view's own layer.
  CALayer *_drawingLayer;
}

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const NanoIconProps>();
    _props = defaultProps;
    self.opaque = NO;
    self.backgroundColor = [UIColor clearColor];
    self.clipsToBounds = NO;
    self.contentMode = UIViewContentModeRedraw;
    self.layer.needsDisplayOnBoundsChange = YES;

    _fitScale = 1.0;
    _baselinePosition = CGPointZero;
    NanoIconTrackLiveView(self);

    // _drawingLayer is created lazily only when inline in Text
  }
  return self;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<NanoIconViewComponentDescriptor>();
}

- (void)updateClippedSubviewsWithClipRect:(__unused CGRect)clipRect
                           relativeToView:(__unused UIView *)clipView {}

#pragma mark - Metrics

// Scale factor to fit the icon font's em square into the view height,
// and the CoreText baseline origin used for all glyph draws.
- (void)_updateMetrics {
  if (!_font) {
    _metricsValid = NO;
    return;
  }
  CGFloat ascent = CTFontGetAscent(_font);
  CGFloat descent = CTFontGetDescent(_font);
  CGFloat totalHeight = ascent + descent;
  _fitScale = (totalHeight > 0) ? (self.bounds.size.height / totalHeight) : 1.0;
  _baselinePosition = CGPointMake(0, descent);
  _metricsValid = YES;
}

- (void)invalidateInlineBaseline {
  _baselineOffsetValid = NO;
  [self setNeedsLayout];
}

// The baseline offset depends on where RN placed the view, so a new frame
// invalidates it.
- (void)updateLayoutMetrics:(const LayoutMetrics &)layoutMetrics
           oldLayoutMetrics:(const LayoutMetrics &)oldLayoutMetrics {
  [super updateLayoutMetrics:layoutMetrics oldLayoutMetrics:oldLayoutMetrics];
  if (layoutMetrics.frame != oldLayoutMetrics.frame) {
    _baselineOffsetValid = NO;
  }
}

// Lazily create the drawing sublayer for inline-in-Text icons.
// The sublayer's frame is shifted upward so the icon overflows the Yoga box.
- (void)_ensureDrawingLayer {
  if (_drawingLayer) return;
  NanoIconDrawingLayer *layer = [NanoIconDrawingLayer layer];
  layer.owner = self;
  layer.opaque = NO;
  layer.needsDisplayOnBoundsChange = YES;
  [self.layer addSublayer:layer];
  _drawingLayer = layer;
}

// Reset inline state when the view moves to a new parent.
- (void)didMoveToSuperview {
  [super didMoveToSuperview];
  _paragraphResolved = NO;
  _paragraph = nil;
  _baselineOffsetValid = NO;
}

// _baselineOffset and _fitScale are both derived from bounds.
- (void)setBounds:(CGRect)bounds {
  if (!CGSizeEqualToSize(self.bounds.size, bounds.size)) {
    _baselineOffsetValid = NO;
    _metricsValid = NO;
  }
  [super setBounds:bounds];
}

#pragma mark - Layout

- (void)layoutSubviews {
  [super layoutSubviews];
  if (!_metricsValid) [self _updateMetrics];
  if (!_paragraphResolved) {
    _paragraph = NanoIconParagraphNeedingBaselineCorrection(self);
    _paragraphResolved = YES;
  }
  if (!_baselineOffsetValid) {
    _baselineOffset = _paragraph ? NanoIconInlineBaselineOffset(self, _paragraph) : 0;
    _baselineOffsetValid = YES;
  }
  [self _layoutDrawingLayer];
}

// Standalone icons use the view's own layer. An icon that needs a baseline correction
// draws in a sublayer shifted by the offset instead, so it can overflow the
// Yoga frame without moving the view itself.
- (void)_layoutDrawingLayer {
  if (_baselineOffset == 0) {
    if (_drawingLayer) {
      [_drawingLayer removeFromSuperlayer];
      _drawingLayer = nil;
      [self.layer setNeedsDisplay];
    }
    return;
  }
  BOOL created = !_drawingLayer;
  [self _ensureDrawingLayer];
  CGRect frame = CGRectMake(0, -_baselineOffset, self.bounds.size.width, self.bounds.size.height);
  if (!CGRectEqualToRect(_drawingLayer.frame, frame)) {
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    _drawingLayer.frame = frame;
    [CATransaction commit];
  }
  if (created) {
    [_drawingLayer setNeedsDisplay];
    self.layer.contents = nil;
  }
}

#pragma mark - Drawing

- (void)displayLayer:(CALayer *)layer {
  if (_drawingLayer) return;
  [self _displayIconInLayer:layer];
}

- (void)_displayIconInLayer:(CALayer *)layer {
  UIImage *image = [self _imageWithSize:layer.bounds.size];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  layer.contents = (__bridge id)image.CGImage;
  [CATransaction commit];
}

- (UIImage *)_imageWithSize:(CGSize)size {
  UITraitCollection *traits = self.traitCollection;
  CGFloat scale = traits.displayScale > 0 ? traits.displayScale : [UIScreen mainScreen].scale;
  // RN's pixel rounding leaves float noise in sizes. Without dropping it, 52.000004 points
  // would get an extra pixel and the icon would be resampled.
  CGSize pixels = CGSizeMake(round(size.width * scale * 100) / 100, round(size.height * scale * 100) / 100);
  if (!_font || !_outlineFont || _glyphs.empty() || pixels.width <= 0 || pixels.height <= 0) return nil;

  NSData *key = [self _imageKeyWithPixels:pixels];
  UIImage *image = [NanoIconImageCache() objectForKey:key];
  if (image) return image;

  UIGraphicsImageRendererFormat *format = [UIGraphicsImageRendererFormat formatForTraitCollection:traits];
  format.scale = 1;
  format.opaque = NO;
  // By default, wide color screens get 16-bit bitmaps, which are slower to draw and twice the size.
  format.preferredRange = UIGraphicsImageRendererFormatRangeStandard;
  for (size_t i = 0; i < _glyphs.size(); i++) {
    CGColorRef color = [self _colorForLayer:i];
    if (color && NanoIconIsOutsideSRGB(color)) format.preferredRange = UIGraphicsImageRendererFormatRangeExtended;
  }
  CGSize imageSize = CGSizeMake(ceil(pixels.width), ceil(pixels.height));
  UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:imageSize format:format];
  image = [renderer imageWithActions:^(UIGraphicsImageRendererContext *context) {
    CGContextScaleCTM(context.CGContext, imageSize.width / size.width, imageSize.height / size.height);
    [self _drawIconInContext:context.CGContext bounds:(CGRect){CGPointZero, size}];
  }];
  NSUInteger cost = CGImageGetBytesPerRow(image.CGImage) * CGImageGetHeight(image.CGImage);
  [NanoIconImageCache() setObject:image forKey:key cost:cost];
  return image;
}

// Everything _drawIconInContext:bounds: depends on. Fonts are never released and
// UIKit's color spaces are singletons, so their addresses identify them.
- (NSData *)_imageKeyWithPixels:(CGSize)size {
  std::vector<double> key = {(double)(uintptr_t)_outlineFont, size.width, size.height};
  for (size_t i = 0; i < _glyphs.size(); i++) {
    key.push_back(_glyphs[i]);
    CGColorRef color = [self _colorForLayer:i];
    size_t count = color ? CGColorGetNumberOfComponents(color) : 0;
    key.push_back((double)(uintptr_t)(color ? CGColorGetColorSpace(color) : NULL));
    key.push_back(count);
    const CGFloat *components = color ? CGColorGetComponents(color) : NULL;
    key.insert(key.end(), components, components + count);
  }
  const auto &viewProps = static_cast<const NanoIconProps &>(*_props);
  key.insert(key.end(), {(double)viewProps.squareGlyphScale, (double)viewProps.advanceWidth, (double)viewProps.unitsPerEm});
  return [NSData dataWithBytes:key.data() length:key.size() * sizeof(double)];
}

// Render multi-color icons by drawing each color layer glyph at the same
// position. Layers stack via painter's order to compose the final icon.
- (void)_drawIconInContext:(CGContextRef)context bounds:(CGRect)bounds {
  if (!_font || !_outlineFont || _glyphs.empty()) return;
  if (!_metricsValid) [self _updateMetrics];

  CGContextSaveGState(context);
  // Flip to CoreText coordinates (Y-up) and apply fit scale.
  CGContextTranslateCTM(context, 0, bounds.size.height);
  CGContextScaleCTM(context, 1.0, -1.0);
  const auto &viewProps = static_cast<const NanoIconProps &>(*_props);
  if (viewProps.squareGlyphScale > 0) {
    CGFloat glyphHeight = MIN(bounds.size.width, bounds.size.height) * viewProps.squareGlyphScale;
    CGFloat glyphScale = glyphHeight / bounds.size.height;
    CGFloat glyphWidth = glyphHeight * viewProps.advanceWidth / viewProps.unitsPerEm;
    CGContextTranslateCTM(context, (bounds.size.width - glyphWidth) / 2, (bounds.size.height - glyphHeight) / 2);
    CGContextScaleCTM(context, glyphScale, glyphScale);
  }
  CGContextScaleCTM(context, _fitScale, _fitScale);
  CGContextTranslateCTM(context, _baselinePosition.x, _baselinePosition.y);
  CGContextScaleCTM(context, CTFontGetSize(_font), CTFontGetSize(_font));

  for (size_t i = 0; i < _glyphs.size(); i++) {
    CGPathRef outline = _glyphs[i] ? NanoIconOutlineForGlyph(_outlineFont, _glyphs[i]) : NULL;
    if (!outline) continue;
    CGColorRef color = [self _colorForLayer:i];
    if (!color) {
      static CGColorRef sBlack = CGColorCreateSRGB(0, 0, 0, 1);
      color = sBlack;
    }
    CGContextSetFillColorWithColor(context, color);
    CGContextAddPath(context, outline);
    CGContextFillPath(context);
  }

  CGContextRestoreGState(context);
}

#pragma mark - Props

- (void)_releaseCachedColors {
  for (CGColorRef c : _cachedCGColors) CGColorRelease(c);
  _cachedCGColors.clear();
  if (_cachedTintCGColor) {
    CGColorRelease(_cachedTintCGColor);
    _cachedTintCGColor = NULL;
  }
}

- (CGColorRef)_colorForLayer:(size_t)index {
  if (_cachedTintCGColor && index < _tintable.size() && _tintable[index]) {
    return _cachedTintCGColor;
  }
  return index < _cachedCGColors.size() ? _cachedCGColors[index] : NULL;
}

// Resolve the layer colors against the current traits into cached CGColorRefs.
// Resolving up front (rather than relying on UIKit's current trait collection at
// draw time) keeps the CALayer inline-in-Text path correct — CoreAnimation does
// not install a trait collection around -drawInContext:.
- (void)_rebuildCachedColors {
  [self _releaseCachedColors];
  UITraitCollection *traits = self.traitCollection;
  _cachedCGColors.resize(_layerColors.count);
  for (NSUInteger i = 0; i < _layerColors.count; i++) {
    UIColor *resolved = [_layerColors[i] resolvedColorWithTraitCollection:traits];
    _cachedCGColors[i] = CGColorRetain(resolved.CGColor);
  }
  if (_tintColor) {
    UIColor *resolved = [_tintColor resolvedColorWithTraitCollection:traits];
    _cachedTintCGColor = CGColorRetain(resolved.CGColor);
  }
}

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps {
  const auto &oldViewProps = static_cast<const NanoIconProps &>(*_props);
  const auto &newViewProps = static_cast<const NanoIconProps &>(*props);

  BOOL fontChanged = NO;
  BOOL needsRedraw = NO;

  if (oldViewProps.fontFamily != newViewProps.fontFamily ||
      oldViewProps.size  != newViewProps.size) {
    _fontFamily = [NSString stringWithUTF8String:newViewProps.fontFamily.c_str()];
    _fontSize = newViewProps.size;
    _font = NanoIconResolveFont(_fontFamily, _fontSize);
    _outlineFont = NanoIconResolveFont(_fontFamily, 1);
    _metricsValid = NO;
    fontChanged = YES;
    needsRedraw = YES;
  }

  // Map Unicode codepoints to font glyph IDs, handling surrogate pairs for codepoints > 0xFFFF.
  if (fontChanged || oldViewProps.codepoints != newViewProps.codepoints) {
    [self _mapGlyphs:newViewProps.codepoints];
    needsRedraw = YES;
  }

  if (oldViewProps.colors != newViewProps.colors) {
    const auto &colors = newViewProps.colors;
    NSMutableArray<UIColor *> *layerColors = [NSMutableArray arrayWithCapacity:colors.size()];
    for (size_t i = 0; i < colors.size(); i++) {
      UIColor *color = RCTUIColorFromSharedColor(colors[i]);
      [layerColors addObject:color ?: [UIColor blackColor]];
    }
    _layerColors = layerColors;
    [self _rebuildCachedColors];
    needsRedraw = YES;
  }

  if (oldViewProps.color != newViewProps.color) {
    _tintColor = newViewProps.color ? RCTUIColorFromSharedColor(newViewProps.color) : nil;
    [self _rebuildCachedColors];
    needsRedraw = YES;
  }

  if (oldViewProps.squareGlyphScale != newViewProps.squareGlyphScale) {
    needsRedraw = YES;
  }

  if (oldViewProps.tintLayers != newViewProps.tintLayers ||
      oldViewProps.codepoints != newViewProps.codepoints) {
    _tintable.assign(newViewProps.codepoints.size(), false);
    for (int layer : newViewProps.tintLayers) {
      if (layer >= 0 && (size_t)layer < _tintable.size()) _tintable[layer] = true;
    }
    needsRedraw = YES;
  }

  [super updateProps:props oldProps:oldProps];
  if (needsRedraw) [self _setNeedsRedraw];
}

- (void)_mapGlyphs:(const std::vector<int32_t> &)codepoints {
  _glyphs.assign(codepoints.size(), 0);
  if (!_font) return;
  for (size_t i = 0; i < codepoints.size(); i++) {
    int32_t cp = codepoints[i];
    if (cp <= 0xFFFF) {
      UniChar ch = (UniChar)cp;
      CTFontGetGlyphsForCharacters(_font, &ch, &_glyphs[i], 1);
    } else {
      UniChar surr[2] = {
        (UniChar)(0xD800 + ((cp - 0x10000) >> 10)),
        (UniChar)(0xDC00 + ((cp - 0x10000) & 0x3FF))
      };
      CGGlyph pair[2] = {0, 0};
      CTFontGetGlyphsForCharacters(_font, surr, pair, 2);
      _glyphs[i] = pair[0];
    }
  }
}

// Trait-dependent colors (DynamicColorIOS, PlatformColor) resolve to a different
// CGColor when the interface style or contrast changes. Fabric does not re-send
// props for that, so re-resolve and redraw here.
- (void)traitCollectionDidChange:(UITraitCollection *)previousTraitCollection {
  [super traitCollectionDidChange:previousTraitCollection];

  if (self.traitCollection.displayScale != previousTraitCollection.displayScale) [self _setNeedsRedraw];
  if (_layerColors.count == 0 && !_tintColor) return;
  if (![self.traitCollection hasDifferentColorAppearanceComparedToTraitCollection:previousTraitCollection]) {
    return;
  }

  [self _rebuildCachedColors];
  [self _setNeedsRedraw];
}

- (void)_resolveFontIfMissing {
  if (_font || _fontFamily.length == 0) return;
  _font = NanoIconResolveFont(_fontFamily, _fontSize);
  _outlineFont = NanoIconResolveFont(_fontFamily, 1);
  if (!_font) return;
  const auto &viewProps = static_cast<const NanoIconProps &>(*_props);
  [self _mapGlyphs:viewProps.codepoints];
  _metricsValid = NO;
  [self _setNeedsRedraw];
}

- (void)_setNeedsRedraw {
  if (_drawingLayer) {
    [_drawingLayer setNeedsDisplay];
  } else {
    [self.layer setNeedsDisplay];
  }
}

- (void)dealloc {
  // _font is borrowed from static cache — do not release
  [sNanoIconLiveViews removeObject:self];
  [self _releaseCachedColors];
}

@end

Class<RCTComponentViewProtocol> NanoIconViewCls(void) {
  return NanoIconView.class;
}
