using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shell;
using System.Windows.Threading;
using System.Web.Script.Serialization;

namespace PatrolWindow
{
    public static class Program
    {
        internal static JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
        private static readonly object OutLock = new object();
        private static PatrolWindow _window;
        private static Dispatcher _dispatcher;
        private static string _token = "";
        private static bool _closing;

        internal static void Send(string type, Dictionary<string, object> extra)
        {
            try
            {
                var payload = new Dictionary<string, object>();
                payload["type"] = type;
                payload["token"] = _token;
                if (extra != null) foreach (var kv in extra) payload[kv.Key] = kv.Value;
                string line = Json.Serialize(payload);
                lock (OutLock)
                {
                    Console.Out.WriteLine(line);
                    Console.Out.Flush();
                }
            }
            catch { }
        }

        internal static void Fail(string message)
        {
            var extra = new Dictionary<string, object>();
            extra["message"] = message;
            Send("error", extra);
        }

        internal static void Shutdown()
        {
            if (_closing) return;
            _closing = true;
            try { if (_window != null) { _window.AllowCloseWithoutEvent = true; _window.Close(); } } catch { }
            try { if (Application.Current != null) Application.Current.Shutdown(); } catch { }
        }

        private static void HandleLine(PatrolWindow window, string line)
        {
            if (string.IsNullOrWhiteSpace(line)) return;
            try
            {
                var obj = Json.DeserializeObject(line) as Dictionary<string, object>;
                if (obj == null) return;
                string type = obj.ContainsKey("type") ? Convert.ToString(obj["type"]) : "";
                if (type == "init")
                {
                    _token = obj.ContainsKey("token") && obj["token"] != null ? Convert.ToString(obj["token"]) : "";
                    var prefs = obj.ContainsKey("preferences") && obj["preferences"] is Dictionary<string, object> ? (Dictionary<string, object>)obj["preferences"] : new Dictionary<string, object>();
                    var feed = obj.ContainsKey("feed") && obj["feed"] is Dictionary<string, object> ? (Dictionary<string, object>)obj["feed"] : new Dictionary<string, object>();
                    window.ApplyInit(prefs, feed, true);
                }
                else if (type == "feed")
                {
                    var feed = obj.ContainsKey("feed") && obj["feed"] is Dictionary<string, object> ? (Dictionary<string, object>)obj["feed"] : new Dictionary<string, object>();
                    window.ApplyFeed(feed);
                }
                else if (type == "stop")
                {
                    Shutdown();
                }
            }
            catch (Exception ex)
            {
                Fail(ex.Message);
            }
        }

        public static int Run()
        {
            var app = new Application();
            app.ShutdownMode = ShutdownMode.OnExplicitShutdown;
            _dispatcher = Dispatcher.CurrentDispatcher;
            _window = new PatrolWindow();
            var win = _window;
            win.Build();

            var input = new Thread(() =>
            {
                try
                {
                    string line;
                    while ((line = Console.In.ReadLine()) != null)
                    {
                        string captured = line;
                        if (_closing) break;
                        _dispatcher.BeginInvoke(new Action(() => { if (!_closing) HandleLine(win, captured); }));
                    }
                }
                catch { }
                try { _dispatcher.BeginInvoke(new Action(() => { if (!_closing) Shutdown(); })); } catch { }
            });
            input.IsBackground = true;
            input.Name = "patrol-window-stdin";
            input.Start();

            app.Run();
            return 0;
        }
    }

    public class PatrolWindow : Window
    {
        private readonly JavaScriptSerializer _json = Program.Json;
        private Border _topbar;
        private ScrollViewer _content;
        private StackPanel _cards;
        private Grid _expandedRoot;
        private Border _collapsedRoot;
        private TextBlock _pinGlyph;
        private Border _pinButton;
        private DispatcherTimer _persistTimer;
        private Rect _expandedBounds = new Rect(0, 0, 760, 380);
        private bool _collapsed;
        private bool _pinned = true;
        private bool _adjusting = false;
        private bool _initialized = false;
        private bool _lastSentValid = false;
        private Rect _lastSent;
        private string _theme = "dark";
        private Dictionary<string, object> _lastFeed;

        private Brush _bgBrush;
        private Brush _titleBrush;
        private Brush _cardBrush;
        private Brush _cardBorderBrush;
        private Brush _textBrush;
        private Brush _mutedBrush;
        private Brush _chipBrush;
        private Brush _hoverBrush;
        private Brush _plusBrush;
        private Brush _minusBrush;
        private Brush _warnBrush;
        private Brush _pinActiveBrush;

        public bool AllowCloseWithoutEvent { get; set; }

        public PatrolWindow()
        {
            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.CanResize;
            AllowsTransparency = false;
            ShowInTaskbar = true;
            ShowActivated = false;
            MinWidth = 320;
            MinHeight = 140;
            Width = 760;
            Height = 380;
            SnapsToDevicePixels = true;
            UseLayoutRounding = true;
            WindowStartupLocation = WindowStartupLocation.Manual;
            WindowChrome.SetWindowChrome(this, new WindowChrome
            {
                CaptionHeight = 0,
                ResizeBorderThickness = new Thickness(6),
                GlassFrameThickness = new Thickness(0),
                CornerRadius = new CornerRadius(0),
                UseAeroCaptionButtons = false,
            });
            _persistTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(350) };
            _persistTimer.Tick += (s, e) => { _persistTimer.Stop(); PersistBounds(); };
            SizeChanged += (s, e) => OnGeometryChanged();
            LocationChanged += (s, e) => OnGeometryChanged();
            Loaded += (s, e) => OnLoaded();
            Closing += (s, e) =>
            {
                if (!AllowCloseWithoutEvent)
                {
                    Program.Send("closed", null);
                }
            };
        }

        public void Build()
        {
            _theme = DetectTheme();
            LoadBrushes();
            Background = _bgBrush;
            Foreground = _textBrush;
            FontFamily = new FontFamily("Microsoft YaHei UI, Segoe UI, sans-serif");
            FontSize = 12;
            var root = new Grid();
            _expandedRoot = new Grid();
            _expandedRoot.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            _expandedRoot.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

            _topbar = new Border { Background = _titleBrush, Padding = new Thickness(6, 4, 4, 4), BorderBrush = _cardBorderBrush, BorderThickness = new Thickness(0, 0, 0, 1) };
            var topGrid = new Grid();
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            _pinButton = MakeButton("", () => TogglePin(), 30, 26, "📌", 12);
            _pinButton.SetValue(Grid.ColumnProperty, 0);
            _pinGlyph = (TextBlock)_pinButton.Child;
            topGrid.Children.Add(_pinButton);
            var title = new TextBlock { Text = "巡查", FontWeight = FontWeights.SemiBold, FontSize = 13, VerticalAlignment = VerticalAlignment.Center, Foreground = _textBrush, Margin = new Thickness(4, 0, 4, 0) };
            title.SetValue(Grid.ColumnProperty, 1);
            topGrid.Children.Add(title);
            var drag = new Border { Background = Brushes.Transparent, Height = 26, HorizontalAlignment = HorizontalAlignment.Stretch, VerticalAlignment = VerticalAlignment.Center };
            drag.MouseLeftButtonDown += (s, e) => { if (e.ClickCount == 1 && !_collapsed) { try { DragMove(); } catch { } OnGeometryChanged(); } };
            drag.SetValue(Grid.ColumnProperty, 2);
            topGrid.Children.Add(drag);
            var collapseBtn = MakeButton("—", () => { if (!_collapsed) EnterCollapsed(); }, 30, 26, "—", 13);
            collapseBtn.SetValue(Grid.ColumnProperty, 3);
            topGrid.Children.Add(collapseBtn);
            var closeBtn = MakeButton("×", () => { Program.Send("closed", null); Program.Shutdown(); }, 30, 26, "×", 16);
            closeBtn.SetValue(Grid.ColumnProperty, 4);
            topGrid.Children.Add(closeBtn);
            _topbar.Child = topGrid;
            _topbar.SetValue(Grid.RowProperty, 0);
            _expandedRoot.Children.Add(_topbar);

            _content = new ScrollViewer { VerticalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled, Padding = new Thickness(10, 8, 10, 10), CanContentScroll = false, Focusable = false };
            _cards = new StackPanel();
            _content.Content = _cards;
            _content.SetValue(Grid.RowProperty, 1);
            _expandedRoot.Children.Add(_content);
            root.Children.Add(_expandedRoot);

            _collapsedRoot = new Border { Background = _titleBrush, BorderBrush = _cardBorderBrush, BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(6), Visibility = Visibility.Collapsed };
            var tabGrid = new Grid();
            tabGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            tabGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var expandBtn = MakeButton("巡查 ▾", () => ExpandFromCollapsed(), 0, 30, "巡查 ▾", 12);
            expandBtn.HorizontalAlignment = HorizontalAlignment.Stretch;
            expandBtn.SetValue(Grid.ColumnProperty, 0);
            expandBtn.Background = Brushes.Transparent;
            tabGrid.Children.Add(expandBtn);
            var collapsedClose = MakeButton("×", () => { Program.Send("closed", null); Program.Shutdown(); }, 28, 30, "×", 14);
            collapsedClose.SetValue(Grid.ColumnProperty, 1);
            tabGrid.Children.Add(collapsedClose);
            _collapsedRoot.Child = tabGrid;
            root.Children.Add(_collapsedRoot);
            Content = root;
        }

        private static string DetectTheme()
        {
            try
            {
                using (var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
                {
                    if (key != null)
                    {
                        object v = key.GetValue("AppsUseLightTheme");
                        if (v is int && (int)v == 1) return "light";
                    }
                }
            }
            catch { }
            return "dark";
        }

        private static SolidColorBrush B(string hex)
        {
            var b = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
            b.Freeze();
            return b;
        }

        private void LoadBrushes()
        {
            if (_theme == "light")
            {
                _bgBrush = B("#F5F6F8");
                _titleBrush = B("#EBEEF2");
                _cardBrush = B("#FFFFFF");
                _cardBorderBrush = B("#D8DDE4");
                _textBrush = B("#1D232A");
                _mutedBrush = B("#68717D");
                _chipBrush = B("#EEF1F5");
                _hoverBrush = B("#D9DFE8");
                _plusBrush = B("#C7362E");
                _minusBrush = B("#127A56");
                _warnBrush = B("#9A6508");
                _pinActiveBrush = B("#2F6FD0");
            }
            else
            {
                _bgBrush = B("#16181C");
                _titleBrush = B("#20242A");
                _cardBrush = B("#1C2026");
                _cardBorderBrush = B("#303641");
                _textBrush = B("#E4E7EC");
                _mutedBrush = B("#98A2B0");
                _chipBrush = B("#272C34");
                _hoverBrush = B("#343B46");
                _plusBrush = B("#FF6E64");
                _minusBrush = B("#46CF95");
                _warnBrush = B("#FFC15A");
                _pinActiveBrush = B("#79B8FF");
            }
        }

        private Border MakeButton(string label, Action onClick, double width, double height, string text, double fontSize)
        {
            var border = new Border
            {
                Width = width,
                Height = height,
                Background = Brushes.Transparent,
                CornerRadius = new CornerRadius(4),
                Cursor = Cursors.Hand,
                VerticalAlignment = VerticalAlignment.Center,
                SnapsToDevicePixels = true,
            };
            if (width <= 0) border.Width = double.NaN;
            var tb = new TextBlock
            {
                Text = text,
                FontSize = fontSize,
                Foreground = _textBrush,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
                TextAlignment = TextAlignment.Center,
            };
            if (text == "📌") tb.FontFamily = new FontFamily("Segoe UI Emoji");
            border.Child = tb;
            border.MouseLeftButtonUp += (s, e) =>
            {
                e.Handled = true;
                try { onClick(); } catch (Exception ex) { Program.Fail(ex.Message); }
            };
            border.MouseEnter += (s, e) => { if (border.Background == Brushes.Transparent) border.Background = _hoverBrush; };
            border.MouseLeave += (s, e) =>
            {
                if (border == _pinButton && _pinned) border.Background = _chipBrush;
                else border.Background = Brushes.Transparent;
            };
            return border;
        }

        private static Rect RectFromDict(object value)
        {
            var d = value as Dictionary<string, object>;
            if (d == null) return Rect.Empty;
            double x = ToDouble(d, "x", double.NaN);
            double y = ToDouble(d, "y", double.NaN);
            double w = ToDouble(d, "width", double.NaN);
            double h = ToDouble(d, "height", double.NaN);
            if (double.IsNaN(x) || double.IsNaN(y) || double.IsNaN(w) || double.IsNaN(h)) return Rect.Empty;
            if (w < 100 || h < 40) return Rect.Empty;
            return new Rect(x, y, w, h);
        }

        private static Dictionary<string, object> DictFromRect(Rect r)
        {
            var d = new Dictionary<string, object>();
            d["x"] = Math.Round(r.X);
            d["y"] = Math.Round(r.Y);
            d["width"] = Math.Round(r.Width);
            d["height"] = Math.Round(r.Height);
            return d;
        }

        private static double ToDouble(Dictionary<string, object> d, string key, double def)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return def;
            try { return Convert.ToDouble(d[key]); } catch { return def; }
        }

        private static bool ToBool(Dictionary<string, object> d, string key, bool def)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return def;
            try { return Convert.ToBoolean(d[key]); } catch { return def; }
        }

        private static Dictionary<string, object> AsDict(object value)
        {
            return value as Dictionary<string, object> ?? new Dictionary<string, object>();
        }

        private double DipScale()
        {
            try { return VisualTreeHelper.GetDpi(this).DpiScaleX; } catch { }
            try { using (var g = System.Drawing.Graphics.FromHwnd(IntPtr.Zero)) return g.DpiX / 96.0; } catch { }
            return 1.0;
        }

        private Rect WorkAreaForPoint(double dipX, double dipY)
        {
            try
            {
                double scale = DipScale();
                int px = (int)Math.Round(dipX * scale);
                int py = (int)Math.Round(dipY * scale);
                var screen = System.Windows.Forms.Screen.FromPoint(new System.Drawing.Point(px, py));
                var wa = screen.WorkingArea;
                return new Rect(wa.Left / scale, wa.Top / scale, wa.Width / scale, wa.Height / scale);
            }
            catch
            {
                return SystemParameters.WorkArea;
            }
        }

        private Rect PrimaryWorkArea()
        {
            try
            {
                double scale = DipScale();
                var wa = System.Windows.Forms.Screen.PrimaryScreen.WorkingArea;
                return new Rect(wa.Left / scale, wa.Top / scale, wa.Width / scale, wa.Height / scale);
            }
            catch
            {
                return SystemParameters.WorkArea;
            }
        }

        private Rect CurrentWorkArea()
        {
            if (_collapsed) return WorkAreaForPoint(_expandedBounds.X + _expandedBounds.Width / 2, _expandedBounds.Y + _expandedBounds.Height / 2);
            double cx = Left + Width / 2;
            double cy = Top + Height / 2;
            var wa = WorkAreaForPoint(cx, cy);
            var r = new Rect(Left, Top, Width, Height);
            bool intersects = r.Left < wa.Right && r.Right > wa.Left && r.Top < wa.Bottom && r.Bottom > wa.Top;
            if (!intersects) wa = WorkAreaForPoint(0, 0);
            return wa;
        }

        private static Rect ClampRect(Rect r, Rect wa)
        {
            double minW = Math.Min(320, wa.Width);
            double minH = Math.Min(140, wa.Height);
            double w = Math.Max(minW, Math.Min(r.Width, wa.Width));
            double h = Math.Max(minH, Math.Min(r.Height, wa.Height));
            double x = Math.Max(wa.Left, Math.Min(r.X, wa.Right - w));
            double y = Math.Max(wa.Top, Math.Min(r.Y, wa.Bottom - h));
            return new Rect(x, y, w, h);
        }

        public void ApplyInit(Dictionary<string, object> prefs, Dictionary<string, object> feed, bool first)
        {
            _initialized = true;
            _pinned = ToBool(prefs, "pinned", true);
            bool wantCollapsed = ToBool(prefs, "collapsed", false);
            bool floating = ToBool(prefs, "floatingWindow", true);
            if (!floating && first)
            {
                Program.Send("closed", null);
                Program.Shutdown();
                return;
            }
            var bounds = prefs.ContainsKey("bounds") ? RectFromDict(prefs["bounds"]) : Rect.Empty;
            _adjusting = true;
            Topmost = _pinned;
            if (!bounds.IsEmpty)
            {
                var wa = WorkAreaForPoint(bounds.X + bounds.Width / 2, bounds.Y + bounds.Height / 2);
                _expandedBounds = ClampRect(bounds, wa);
            }
            else
            {
                var wa = PrimaryWorkArea();
                double w = Math.Min(760, wa.Width);
                double h = Math.Min(380, wa.Height);
                _expandedBounds = ClampRect(new Rect(wa.Right - w - 24, wa.Bottom - h - 24, w, h), wa);
            }
            UpdatePinVisual();
            ApplyFeed(feed);
            if (first) Show();
            if (wantCollapsed) ConfigureCollapsed(true, false); else ConfigureCollapsed(false, false);
            _adjusting = false;
            _lastSentValid = false;
            Dispatcher.BeginInvoke(new Action(() =>
            {
                _adjusting = false;
                _lastSent = new Rect(Left, Top, Width, Height);
                _lastSentValid = true;
                var extra = new Dictionary<string, object>();
                extra["pinned"] = _pinned;
                extra["collapsed"] = _collapsed;
                extra["bounds"] = DictFromRect(_collapsed ? _expandedBounds : new Rect(Left, Top, Width, Height));
                Program.Send("ready", extra);
            }), DispatcherPriority.ApplicationIdle);
        }

        private void OnLoaded()
        {
            if (!_initialized) return;
            if (!_collapsed)
            {
                var wa = CurrentWorkArea();
                var rect = ClampRect(new Rect(Left, Top, Width, Height), wa);
                if (rect != new Rect(Left, Top, Width, Height))
                {
                    _adjusting = true;
                    Left = rect.X; Top = rect.Y; Width = rect.Width; Height = rect.Height;
                    _adjusting = false;
                }
                _expandedBounds = new Rect(Left, Top, Width, Height);
            }
            _lastSent = _collapsed ? _expandedBounds : new Rect(Left, Top, Width, Height);
            _lastSentValid = true;
        }

        private void UpdatePinVisual()
        {
            if (_pinGlyph == null) return;
            _pinGlyph.Foreground = _pinned ? _pinActiveBrush : _mutedBrush;
            _pinButton.Background = _pinned ? _chipBrush : Brushes.Transparent;
            _pinButton.ToolTip = _pinned ? "取消置顶" : "置顶";
        }

        private void TogglePin()
        {
            _pinned = !_pinned;
            Topmost = _pinned;
            UpdatePinVisual();
            var extra = new Dictionary<string, object>();
            extra["pinned"] = _pinned;
            Program.Send("pinned", extra);
        }

        private void ConfigureCollapsed(bool collapsed, bool notify)
        {
            if (collapsed)
            {
                _collapsedRoot.Visibility = Visibility.Visible;
                _expandedRoot.Visibility = Visibility.Collapsed;
                ShowInTaskbar = false;
                MinWidth = 0;
                MinHeight = 0;
                ResizeMode = ResizeMode.NoResize;
                Width = 126;
                Height = 34;
                var wa = WorkAreaForPoint(_expandedBounds.X + _expandedBounds.Width / 2, _expandedBounds.Y + _expandedBounds.Height / 2);
                Left = Math.Round(wa.Left + (wa.Width - Width) / 2);
                Top = Math.Round(wa.Top + 6);
            }
            else
            {
                _collapsedRoot.Visibility = Visibility.Collapsed;
                _expandedRoot.Visibility = Visibility.Visible;
                ShowInTaskbar = true;
                MinWidth = 320;
                MinHeight = 140;
                ResizeMode = ResizeMode.CanResize;
                var wa = WorkAreaForPoint(_expandedBounds.X + _expandedBounds.Width / 2, _expandedBounds.Y + _expandedBounds.Height / 2);
                var rect = ClampRect(_expandedBounds, wa);
                _expandedBounds = rect;
                Left = rect.X; Top = rect.Y; Width = rect.Width; Height = rect.Height;
            }
            _collapsed = collapsed;
            if (notify)
            {
                var extra = new Dictionary<string, object>();
                extra["bounds"] = DictFromRect(_expandedBounds);
                extra["pinned"] = _pinned;
                Program.Send(collapsed ? "collapsed" : "expanded", extra);
            }
            _lastSentValid = false;
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (_collapsed) _lastSent = _expandedBounds; else _lastSent = new Rect(Left, Top, Width, Height);
                _lastSentValid = true;
            }), DispatcherPriority.ApplicationIdle);
        }

        private void EnterCollapsed()
        {
            if (_collapsed) return;
            _expandedBounds = new Rect(Left, Top, Width, Height);
            _adjusting = true;
            ConfigureCollapsed(true, true);
            _adjusting = false;
        }

        private void ExpandFromCollapsed()
        {
            if (!_collapsed) return;
            _adjusting = true;
            ConfigureCollapsed(false, true);
            _adjusting = false;
            try { Activate(); } catch { }
        }

        private void OnGeometryChanged()
        {
            if (!_initialized || _adjusting || _collapsed) return;
            if (!_lastSentValid) return;
            if (WindowState != WindowState.Normal) return;
            _persistTimer.Stop();
            _persistTimer.Start();
        }

        private void PersistBounds()
        {
            if (!_initialized || _adjusting || _collapsed || WindowState != WindowState.Normal) return;
            var wa = CurrentWorkArea();
            var current = new Rect(Left, Top, Width, Height);
            var clamped = ClampRect(current, wa);
            bool sizeChanged = !_lastSentValid || Math.Abs(clamped.Width - _lastSent.Width) > 1 || Math.Abs(clamped.Height - _lastSent.Height) > 1;
            bool moved = !_lastSentValid || Math.Abs(clamped.X - _lastSent.X) > 1 || Math.Abs(clamped.Y - _lastSent.Y) > 1;
            if (clamped != current)
            {
                _adjusting = true;
                Left = clamped.X; Top = clamped.Y; Width = clamped.Width; Height = clamped.Height;
                _adjusting = false;
            }
            _expandedBounds = new Rect(Left, Top, Width, Height);
            if (!sizeChanged && !moved) return;
            _lastSent = new Rect(Left, Top, Width, Height);
            _lastSentValid = true;
            var extra = new Dictionary<string, object>();
            extra["bounds"] = DictFromRect(_expandedBounds);
            extra["pinned"] = _pinned;
            Program.Send(sizeChanged ? "resized" : "moved", extra);
        }

        private ToolTip MakeTip(string text)
        {
            var tip = new ToolTip
            {
                Content = new TextBlock { Text = text, TextWrapping = TextWrapping.Wrap, MaxWidth = 420, FontSize = 12 },
                Placement = System.Windows.Controls.Primitives.PlacementMode.Mouse,
            };
            return tip;
        }

        private void ApplyTip(FrameworkElement element, string tip)
        {
            if (string.IsNullOrEmpty(tip)) return;
            element.ToolTip = MakeTip(tip);
            ToolTipService.SetInitialShowDelay(element, 350);
            ToolTipService.SetShowDuration(element, 12000);
        }

        private Brush ToneBrush(string tone)
        {
            if (tone == "plus") return _plusBrush;
            if (tone == "minus") return _minusBrush;
            if (tone == "warn") return _warnBrush;
            return _textBrush;
        }

        public void ApplyFeed(Dictionary<string, object> feed)
        {
            _lastFeed = feed;
            if (_cards == null) return;
            _cards.Children.Clear();
            object entriesObj;
            var entries = feed != null && feed.TryGetValue("entries", out entriesObj) ? entriesObj as object[] : null;
            if (entries == null || entries.Length == 0)
            {
                _cards.Children.Add(new TextBlock { Text = "暂无巡查数据", Foreground = _mutedBrush, FontSize = 12, Margin = new Thickness(4, 6, 4, 6) });
                return;
            }
            foreach (object entryObj in entries)
            {
                var entry = entryObj as Dictionary<string, object>;
                if (entry == null) continue;
                _cards.Children.Add(BuildCard(entry));
            }
        }

        private Border BuildCard(Dictionary<string, object> entry)
        {
            var card = new Border
            {
                Background = _cardBrush,
                BorderBrush = _cardBorderBrush,
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(8),
                Padding = new Thickness(10, 7, 10, 9),
                Margin = new Thickness(0, 0, 0, 8),
                SnapsToDevicePixels = true,
            };
            var stack = new StackPanel();
            string title = entry.ContainsKey("title") && entry["title"] != null ? Convert.ToString(entry["title"]) : "巡查";
            var doc = AsDict(entry.ContainsKey("doc") ? entry["doc"] : null);
            string flags = doc.ContainsKey("flags") && doc["flags"] != null ? Convert.ToString(doc["flags"]) : "";
            string time = doc.ContainsKey("time") && doc["time"] != null ? Convert.ToString(doc["time"]) : "";
            var header = new Grid();
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var leftHeader = new StackPanel { Orientation = Orientation.Horizontal };
            leftHeader.Children.Add(new TextBlock { Text = title, FontSize = 13, FontWeight = FontWeights.SemiBold, Foreground = _textBrush, VerticalAlignment = VerticalAlignment.Center });
            if (!string.IsNullOrEmpty(flags))
            {
                leftHeader.Children.Add(new TextBlock { Text = flags, FontSize = 11, Foreground = _warnBrush, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(8, 0, 0, 0) });
            }
            header.Children.Add(leftHeader);
            var timeBlock = new TextBlock { Text = time, FontSize = 11, Foreground = _mutedBrush, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(8, 0, 0, 0) };
            timeBlock.SetValue(Grid.ColumnProperty, 1);
            header.Children.Add(timeBlock);
            stack.Children.Add(header);

            var state = AsDict(doc.ContainsKey("state") ? doc["state"] : null);
            string stateText = state.ContainsKey("text") && state["text"] != null ? Convert.ToString(state["text"]) : "";
            bool stateWarn = ToBool(state, "warn", false);
            if (!string.IsNullOrEmpty(stateText))
            {
                var stateBlock = new TextBlock { Text = stateText, FontSize = 12, FontWeight = FontWeights.Medium, Foreground = stateWarn ? _warnBrush : _textBrush, Margin = new Thickness(0, 4, 0, 2), TextWrapping = TextWrapping.Wrap };
                ApplyTip(stateBlock, state.ContainsKey("tip") && state["tip"] != null ? Convert.ToString(state["tip"]) : "");
                stack.Children.Add(stateBlock);
            }

            var itemsObj = doc.ContainsKey("items") ? doc["items"] as object[] : null;
            if (itemsObj != null && itemsObj.Length > 0)
            {
                WrapPanel currentWrap = null;
                foreach (object itemObj in itemsObj)
                {
                    var item = itemObj as Dictionary<string, object>;
                    if (item == null) continue;
                    string kind = item.ContainsKey("kind") && item["kind"] != null ? Convert.ToString(item["kind"]) : "chip";
                    if (kind == "lead")
                    {
                        currentWrap = null;
                        stack.Children.Add(BuildLead(item));
                    }
                    else
                    {
                        if (currentWrap == null)
                        {
                            currentWrap = new WrapPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 2, 0, 0) };
                            stack.Children.Add(currentWrap);
                        }
                        currentWrap.Children.Add(kind == "group" ? BuildGroup(item) : BuildChip(item));
                    }
                }
            }
            card.Child = stack;
            return card;
        }

        private FrameworkElement BuildChip(Dictionary<string, object> item)
        {
            string text = item.ContainsKey("text") && item["text"] != null ? Convert.ToString(item["text"]) : "";
            string tip = item.ContainsKey("tip") && item["tip"] != null ? Convert.ToString(item["tip"]) : "";
            string tone = item.ContainsKey("tone") && item["tone"] != null ? Convert.ToString(item["tone"]) : "";
            var border = new Border
            {
                Background = _chipBrush,
                CornerRadius = new CornerRadius(6),
                Padding = new Thickness(6, 3, 7, 3),
                Margin = new Thickness(0, 0, 4, 4),
            };
            var tb = new TextBlock { Text = text, FontSize = 12, Foreground = ToneBrush(tone), FontFamily = new FontFamily("Microsoft YaHei UI, Segoe UI, sans-serif") };
            border.Child = tb;
            if (!string.IsNullOrEmpty(tip)) ApplyTip(border, tip);
            return border;
        }

        private FrameworkElement BuildGroup(Dictionary<string, object> item)
        {
            string label = item.ContainsKey("label") && item["label"] != null ? Convert.ToString(item["label"]) : "";
            string tip = item.ContainsKey("tip") && item["tip"] != null ? Convert.ToString(item["tip"]) : "";
            var panel = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 4, 4) };
            var labelBlock = new TextBlock { Text = label, FontSize = 11, Foreground = _mutedBrush, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(2, 0, 4, 2), FontWeight = FontWeights.SemiBold };
            panel.Children.Add(labelBlock);
            var right = new WrapPanel { Orientation = Orientation.Horizontal };
            panel.Children.Add(right);
            var kidsObj = item.ContainsKey("items") ? item["items"] as object[] : null;
            if (kidsObj != null)
            {
                foreach (object kidObj in kidsObj)
                {
                    var kid = kidObj as Dictionary<string, object>;
                    if (kid == null) continue;
                    var chip = BuildChip(kid);
                    chip.Margin = new Thickness(0, 0, 4, 0);
                    right.Children.Add(chip);
                }
            }
            if (!string.IsNullOrEmpty(tip)) ApplyTip(panel, tip);
            return panel;
        }

        private FrameworkElement BuildLead(Dictionary<string, object> item)
        {
            string text = item.ContainsKey("text") && item["text"] != null ? Convert.ToString(item["text"]) : "";
            string tip = item.ContainsKey("tip") && item["tip"] != null ? Convert.ToString(item["tip"]) : "";
            string tone = item.ContainsKey("tone") && item["tone"] != null ? Convert.ToString(item["tone"]) : "";
            var border = new Border
            {
                Background = _chipBrush,
                CornerRadius = new CornerRadius(6),
                Padding = new Thickness(7, 4, 7, 4),
                Margin = new Thickness(0, 2, 0, 4),
            };
            var tb = new TextBlock { Text = text, FontSize = 12, Foreground = ToneBrush(tone), TextWrapping = TextWrapping.Wrap };
            border.Child = tb;
            if (!string.IsNullOrEmpty(tip)) ApplyTip(border, tip);
            return border;
        }
    }
}
