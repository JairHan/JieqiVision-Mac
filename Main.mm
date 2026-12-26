#import <WebKit/WebKit.h>
#import <AVFoundation/AVFoundation.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <CoreImage/CoreImage.h>
#include "Scan.hpp"
#include "BookReader.hpp"
#include "EngineProfiles.hpp"
#include "SampleStore.hpp"
#include "MoveControl.hpp"
#include "MoveEvidence.hpp"
#include "ControlAccess.hpp"
#include "AndroidInput.hpp"
#include "ContinueControl.hpp"
#import <QuartzCore/QuartzCore.h>
#include <atomic>
static NSString *resource(NSString *name){return [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:name];}
static void asyncMain(dispatch_block_t b){dispatch_async(dispatch_get_main_queue(),b);}
static NSString *json(id payload){
    NSData *d=[NSJSONSerialization dataWithJSONObject:payload options:NSJSONWritingFragmentsAllowed error:nil];
    return [[NSString alloc]initWithData:d encoding:NSUTF8StringEncoding]?:@"null";
}
static NSString *dataURL(CGImageRef img){
    NSBitmapImageRep *b=[[NSBitmapImageRep alloc]initWithCGImage:img];
    NSData *bytes=[b representationUsingType:NSBitmapImageFileTypeJPEG properties:@{NSImageCompressionFactor:@.88}];
    return [@"data:image/jpeg;base64," stringByAppendingString:[bytes base64EncodedStringWithOptions:0]];
}
typedef void (^WindowFrameReply)(CGImageRef,double);
typedef void (^Reply)(id,NSString *);
@interface JieApp : NSObject<NSApplicationDelegate,NSURLSessionDataDelegate,WKScriptMessageHandlerWithReply,WKNavigationDelegate,WKUIDelegate,SCContentSharingPickerObserver,SCStreamOutput,SCStreamDelegate,NSWindowDelegate>{
    NSWindow *window;
    NSRect desktopFrame;
    BOOL compactWindow;
    WKWebView *web;
    // 对比与本地联赛使用完全隔离的管道、计时器和输出通道，没有采集、热键或点击票据。
    JieApp *firstSeat,*secondSeat;
    __weak JieApp *relay;
    NSInteger seatNumber;
    NSTask *engine;
    NSString *engineSession,*eyeTime;
    NSString *searchTask,*searchRole,*searchArm,*handToken;
    NSUInteger searchEpoch,searchAttempt;
    dispatch_source_t handTimer;
    id playingActivity;
    double handStart,searchEnd,earliestAction,handMinimum,recoveryFloor;
    BOOL searchStopSent;
    const Engines::Profile *profile;
    NSUInteger captureSequence,sourceSession;
    NSInteger skin,streamRate;
    double lastSignal,signalCheck,lastCapture;
    BOOL suspended;
    NSUInteger silentRefreshes;
    BOOL waitingForVisible;
    NSPipe *pipeIn,*pipeOut;
    NSMutableData *pending;
    SCStream *stream;
    SCContentFilter *selectedFilter;
    NSUInteger streamAttempts,streamRepair,geometryEpoch;
    CGRect observedRect;
    double lastGeometryCheck;
    BOOL confirmCache;
    AVSpeechSynthesizer *narrator;
    dispatch_queue_t inference;
    CIContext *ci;
    CGImageRef latest;
    CGRect manual;
    std::unique_ptr<Detector> detector;
    BoardCache cache;
    std::atomic<int> version;
    BOOL busy,paused,changed,forceScan;
    int repeats;
    NSTimer *timer;
    NSString *source;
    CGWindowID mirrorID;
    pid_t mirrorPID;
    WindowFrameReply waitingFrame;
    NSUInteger frameRequest;
    double requestedAt;
    BOOL fastRefresh;
    SCStreamConfiguration *mirrorConfig;
    EventHotKeyRef panicKey;
    EventHandlerRef panicHandler;
    NSString *inputRoute,*phoneSerial,*phoneFocus;
    NSSet *permittedDevices;
    dispatch_queue_t inputQueue,libraryQueue;
    NSURLSessionDataTask *cloudTask;
    std::atomic<int> inputEpoch;
    CGRect phoneScreen;
    NSString *continueKey,*referenceKey,*seriesDevice,*seriesFocus,*seriesRoute;
    std::atomic<int> seriesEpoch;
    NSArray *continueSteps;
    id referenceImage;
    NSUInteger continueIndex,lastProbeSequence,matchSequence;
    NSString *inputInFlight;
    double releasedAfter;
    double nextCheck,matchAt,activatedAt;
    BOOL continueBusy,awaitingGame;
    NSUInteger continuedCount,continueLimit,matchIndex;
    double continueDelay;
    CGPoint matchedPoint,lastSeriesClick;
    NSUInteger lastSeriesIndex;
    NSMutableIndexSet *completedButtons;
    BOOL anyOrder;
    NSString *armedKey,*mySide,*lastFen,*lastBest,*postedFen,*verifiedKey;
    // 每手只保留本次选中窗口的稀疏颜色特征，原始复核图不离开进程。
    MoveEvidence::Board verifiedBoard;
    QMMoveHand *currentHand;
    NSString *inputBlocker;
    ClickPair blockedPoints;
    NSDictionary *verifiedFrame;
    CGRect verifiedBounds;
    double verifiedTime;
    BOOL acceptingBest,moveHeld;
    dispatch_queue_t sampleQueue;
    NSMutableArray *sampleFrames,*recentSamples;
    NSUInteger sampleIndex,sampleCount,sampleEpoch;
    uint64_t sampleBytes,archiveBytes;
    NSUInteger archiveCount;
    BOOL autoFull,manualFull;
    CFTimeInterval lastFailureTime;
    BOOL collecting,sampleWriting;
    CFTimeInterval lastSampleTime;
    NSString *sampleNotice;
}
-(void)nextWindowFrame:(WindowFrameReply)completion;
-(void)finishArm:(NSDictionary*)a reply:(Reply)reply;
-(BOOL)boundToEngine:(NSDictionary*)a;
-(void)stopNext:(NSString*)message;
-(void)holdMove;
-(void)pauseInputForSignal;
-(void)signalInputChange;
-(void)forgetHand;
-(void)finishWindowFrame:(CGImageRef)image time:(double)time;
-(void)endScan:(id)sender;
-(void)status:(NSString*)state message:(NSString*)msg;
@end
@implementation JieApp
#include "BookDriver.inc"
#include "ControlSupport.inc"
#include "ContinueDriver.inc"
#include "SearchDriver.inc"
#include "StreamHealth.inc"
#include "MoveRecovery.inc"
#include "MoveDriver.inc"
#include "BoardSamples.inc"
-(void)applicationDidFinishLaunching:(NSNotification *)note {
    version=0;streamRate=12;inputEpoch=0;seriesEpoch=0;
    inputQueue=dispatch_queue_create("local.jieqi.device",DISPATCH_QUEUE_SERIAL);
    libraryQueue=dispatch_queue_create("local.qimou.library",dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL,QOS_CLASS_UTILITY,0));
    [self startSamples];
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(thermalChanged:) name:NSProcessInfoThermalStateDidChangeNotification object:nil];
    EventTypeSpec keyEvent={kEventClassKeyboard,kEventHotKeyPressed};
    InstallApplicationEventHandler(&receiveHotkey,1,&keyEvent,NULL,&panicHandler);
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(panic:) name:@"JieQiEmergencyStop" object:nil];
    for(NSString *name in @[NSWorkspaceWillSleepNotification,NSWorkspaceScreensDidSleepNotification,NSWorkspaceSessionDidResignActiveNotification])
        [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self selector:@selector(interrupt:) name:name object:nil];
    inference=dispatch_queue_create("local.jieqi.vision",DISPATCH_QUEUE_SERIAL);
    ci=[CIContext contextWithOptions:@{kCIContextCacheIntermediates:@NO}];
    NSMenu *bar=[NSMenu new];
    NSMenuItem *root=[bar addItemWithTitle:@"棋眸" action:nil keyEquivalent:@""];
    NSMenu *appMenu=[NSMenu new];root.submenu=appMenu;
    [appMenu addItemWithTitle:@"关于棋眸" action:@selector(about:) keyEquivalent:@""];
    [appMenu addItemWithTitle:@"打开原版 JieqiBox" action:@selector(original:) keyEquivalent:@""];
    [appMenu addItem:[NSMenuItem separatorItem]];
    [appMenu addItemWithTitle:@"隐藏" action:@selector(hide:) keyEquivalent:@"h"];
    [appMenu addItemWithTitle:@"退出" action:@selector(terminate:) keyEquivalent:@"q"];
    NSMenu *edit=[[NSMenu alloc]initWithTitle:@"编辑"];
    [bar addItemWithTitle:@"编辑" action:nil keyEquivalent:@""].submenu=edit;
    [edit addItemWithTitle:@"剪切" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"复制" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
    // 菜单命令只带固定索引，由当前工作台按编辑、连线与输入焦点统一判断能否执行。
    NSMenu *(^makeMenu)(NSString *)=^NSMenu*(NSString *title){
        NSMenu *menu=[[NSMenu alloc]initWithTitle:title];
        [bar addItemWithTitle:title action:nil keyEquivalent:@""].submenu=menu;
        return menu;
    };
    void (^entry)(NSMenu*,NSInteger,NSString*,NSString*,BOOL)=^(NSMenu *menu,NSInteger index,NSString *name,NSString *key,BOOL shift){
        NSMenuItem *item=[menu addItemWithTitle:name action:@selector(studyAction:) keyEquivalent:key];
        item.tag=index;
        if(shift)item.keyEquivalentModifierMask=NSEventModifierFlagCommand|NSEventModifierFlagShift;
    };
    [appMenu insertItemWithTitle:@"设置…" action:@selector(studyAction:) keyEquivalent:@"," atIndex:1].tag=6;
    NSMenu *document=makeMenu(@"文件");
    entry(document,0,@"新建棋局…",@"n",NO);
    entry(document,1,@"导入棋谱…",@"u",NO);
    entry(document,2,@"保存与导出…",@"s",NO);
    entry(document,8,@"本机棋谱库…",@"b",NO);
    entry(document,9,@"开局库…",@"",NO);
    entry(document,35,@"云库查询…",@"",NO);
    entry(document,10,@"导出局面图片…",@"",NO);
    NSMenu *game=makeMenu(@"棋局");
    entry(game,3,@"编辑局面…",@"e",NO);
    entry(game,4,@"翻转视图",@"f",NO);
    entry(game,11,@"人机对局…",@"",NO);
    entry(game,12,@"悔棋，保留变着",@"z",YES);
    entry(game,13,@"复制 FEN",@"c",YES);
    entry(game,14,@"输入 FEN…",@"v",YES);
    entry(game,15,@"转换行棋方",@"",NO);
    entry(game,16,@"播放或暂停棋谱",@"",NO);
    NSMenu *analysis=makeMenu(@"分析");
    entry(analysis,5,@"开始或停止分析",@"k",NO);
    entry(analysis,17,@"本手立即出招",@"r",YES);
    entry(analysis,18,@"用时与后台思考…",@"t",YES);
    entry(analysis,19,@"只分析选中的棋子",@"",NO);
    entry(analysis,20,@"排除首选，换一招",@"",NO);
    entry(analysis,21,@"开始或停止全局复盘",@"",NO);
    entry(analysis,22,@"将当前局面存为练习…",@"",NO);
    entry(analysis,36,@"本地引擎双局赛…",@"",NO);
    entry(analysis,37,@"双引擎对比",@"",NO);
    entry(analysis,23,@"引擎与连线记录…",@"d",YES);
    NSMenu *layout=makeMenu(@"视图");
    entry(layout,7,@"切换悬浮棋盘",@"m",YES);
    entry(layout,24,@"分析布局",@"1",NO);
    entry(layout,25,@"连线布局",@"2",NO);
    entry(layout,26,@"复盘布局",@"3",NO);
    entry(layout,27,@"练习布局",@"4",NO);
    entry(layout,28,@"恢复默认布局",@"",NO);
    entry(layout,29,@"棋盘与外观…",@"",NO);
    entry(layout,30,@"使用说明与快捷键…",@"",NO);
    entry(layout,31,@"经典揭棋界面…",@"",NO);
    NSMenu *capture=[[NSMenu alloc]initWithTitle:@"识别"];
    [bar addItemWithTitle:@"识别" action:nil keyEquivalent:@""].submenu=capture;
    [capture addItemWithTitle:@"选择游戏或投屏窗口…" action:@selector(pick:) keyEquivalent:@"l"];
    [capture addItemWithTitle:@"打开棋盘图片…" action:@selector(openImage:) keyEquivalent:@"o"];
    [capture addItemWithTitle:@"识别剪贴板图片" action:@selector(pasteImage:) keyEquivalent:@"i"];
    [capture addItemWithTitle:@"停止识别" action:@selector(endScan:) keyEquivalent:@"."];
    entry(capture,32,@"暂停或继续跟随",@"",NO);
    entry(capture,33,@"框选棋盘…",@"",NO);
    entry(capture,34,@"自动走棋与续盘设置…",@"",NO);
    [capture addItem:[NSMenuItem separatorItem]];
    [capture addItemWithTitle:@"紧急停止走棋与续盘" action:@selector(panic:) keyEquivalent:@""];
    NSApp.mainMenu=bar;
    NSRect f=NSScreen.mainScreen.visibleFrame;
    window=[[NSWindow alloc]initWithContentRect:NSMakeRect(0,0,MIN(1190.,f.size.width-52),MIN(844.,f.size.height-75))
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskMiniaturizable|NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    window.title=@"棋眸";
    window.minSize=NSMakeSize(865,640);
    window.releasedWhenClosed=NO;
    window.delegate=self;
    [window center];
    // 保留旧版窗口布局的存储键，首次打开棋眸时沿用原有位置和大小。
    [window setFrameAutosaveName:@"JieqiVisionMain"];
    // 并排使用时旧窗口有时伸到屏幕外，刚好遮掉右侧的自动走棋开关。优先保留左边给投屏。
    NSRect available=(window.screen?:NSScreen.mainScreen).visibleFrame,frame=window.frame;
    if(!NSContainsRect(available,frame)){
        CGFloat width=NSMaxX(available)-frame.origin.x;
        if(width>=window.minSize.width&&width<frame.size.width)frame.size.width=width;
        frame.size.width=MIN(frame.size.width,available.size.width);
        frame.size.height=MIN(frame.size.height,available.size.height);
        frame.origin.x=MAX(available.origin.x,MIN(frame.origin.x,NSMaxX(available)-frame.size.width));
        frame.origin.y=MAX(available.origin.y,MIN(frame.origin.y,NSMaxY(available)-frame.size.height));
        [window setFrame:frame display:NO];
    }
    WKWebViewConfiguration *cfg=[WKWebViewConfiguration new];
    // WebKit 可能只报告部分逻辑核。仅向随应用加载的本地主页提供两个资源上限所需的数值。
    NSProcessInfo *host=NSProcessInfo.processInfo;
    NSString *capacity=[NSString stringWithFormat:
        @"if(location.protocol==='file:')Object.defineProperty(window,'qiMouHardware',{value:Object.freeze({processors:%lu,memoryMB:%llu})});",
        (unsigned long)host.processorCount,(unsigned long long)(host.physicalMemory/1048576)];
    [cfg.userContentController addUserScript:[[WKUserScript alloc]initWithSource:capacity
        injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    // 在游戏窗口获得焦点时仍要处理落子事件，禁止 WebKit 暂停后台页面的消息调度。
    cfg.preferences.inactiveSchedulingPolicy=WKInactiveSchedulingPolicyNone;
    [cfg.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"native"];
    web=[[WKWebView alloc]initWithFrame:window.contentView.bounds configuration:cfg];
    web.navigationDelegate=self;
    web.UIDelegate=self;
    window.contentView=web;
    [web loadFileURL:[NSURL fileURLWithPath:resource(@"www/index.html")] allowingReadAccessToURL:[NSURL fileURLWithPath:resource(@"www")]];
    [window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    [SCContentSharingPicker.sharedPicker addObserver:self];
    timer=[NSTimer scheduledTimerWithTimeInterval:.083 target:self selector:@selector(scan) userInfo:nil repeats:YES];
}
// 小屏幕投屏时把分析窗口移至共享目标的一侧。只调整本窗口，不更改被共享应用的大小、焦点和层级。
-(BOOL)setCompactBoard:(BOOL)on {
    if(compactWindow==on)return YES;
    if(window.styleMask&NSWindowStyleMaskFullScreen)return NO;
    if(!inputInFlight&&!currentHand)[self holdMove];
    if(on){
        desktopFrame=window.frame;
        [window setFrameAutosaveName:@""];
        NSScreen *screen=window.screen?:NSScreen.mainScreen;
        NSRect visible=screen.visibleFrame;
        NSRect target=visibleBounds(mirrorID,mirrorPID);
        CGFloat width=MIN(390.,floor(visible.size.height*.58));
        NSRect goal=NSMakeRect(NSMaxX(visible)-width-12,NSMaxY(visible)-MIN(visible.size.height-20,width*1.285+124)-10,width,MIN(visible.size.height-20,width*1.285+124));
        if(!CGRectIsEmpty(target) && CGRectGetMidX(target)>NSMidX(visible))goal.origin.x=visible.origin.x+12;
        window.minSize=NSMakeSize(310,460);
        window.level=NSFloatingWindowLevel;
        [window setFrame:goal display:YES];
    }else{
        window.level=NSNormalWindowLevel;
        window.minSize=NSMakeSize(865,640);
        [window setFrame:[window constrainFrameRect:desktopFrame toScreen:window.screen] display:YES];
        [window setFrameAutosaveName:@"JieqiVisionMain"];
    }
    compactWindow=on;
    return YES;
}
-(void)studyAction:(NSMenuItem*)sender {
    [self emit:@"onStudyAction" value:@(sender.tag)];
}
-(void)about:(id)sender {
    NSAlert *a=[NSAlert new];a.messageText=@"棋眸 · QiMou";
    a.informativeText=[NSString stringWithFormat:@"象棋与揭棋 %@  ·  Apple Silicon\n界面  JieqiBox 0.7.2 / Velithia\n识别  JieqiModels / jieqi_ai / ONNX Runtime\n象棋  Pikafish / Fairy-Stockfish / ElephantEye\n揭棋  PikaJieQi / AB JChess / JQE\n\n仅在手动启用走棋或续盘后操作已选目标。使用 ⌃⌥. 可紧急停止。",NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"]];
    [a runModal];
}
-(void)original:(id)sender { [NSWorkspace.sharedWorkspace openURL:[NSURL fileURLWithPath:@"/Applications/JieqiBox.app"]]; }
-(BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app{return YES;}
-(void)applicationWillTerminate:(NSNotification*)n {
    if(panicHandler)RemoveEventHandler(panicHandler);
    [NSNotificationCenter.defaultCenter removeObserver:self];
    [cloudTask cancel];
    [firstSeat killEngine];[secondSeat killEngine];
    [timer invalidate];[self endScan:nil];[self killEngine];
    [SCContentSharingPicker.sharedPicker removeObserver:self];
}
-(void)webView:(WKWebView*)v decidePolicyForNavigationAction:(WKNavigationAction *)nav decisionHandler:(void (^)(WKNavigationActionPolicy))done {
    NSURL *url=nav.request.URL;
    BOOL own=url.isFileURL&&[url.path isEqualToString:resource(@"www/index.html")];
    if(!own && nav.navigationType==WKNavigationTypeLinkActivated && [url.scheme isEqualToString:@"https"]) [NSWorkspace.sharedWorkspace openURL:url];
    done(own?WKNavigationActionPolicyAllow:WKNavigationActionPolicyCancel);
}
-(void)webView:(WKWebView*)v runJavaScriptAlertPanelWithMessage:(NSString*)msg initiatedByFrame:(WKFrameInfo*)info completionHandler:(void (^)(void))done {
    NSAlert *a=[NSAlert new];a.messageText=msg;[a runModal];done();
}
-(void)webView:(WKWebView*)v runJavaScriptConfirmPanelWithMessage:(NSString*)msg initiatedByFrame:(WKFrameInfo*)info completionHandler:(void (^)(BOOL))done{
    NSAlert *a=[NSAlert new];a.messageText=msg;[a addButtonWithTitle:@"确定"];[a addButtonWithTitle:@"取消"];done([a runModal]==NSAlertFirstButtonReturn);
}
-(void)webView:(WKWebView*)v runOpenPanelWithParameters:(WKOpenPanelParameters*)parameters initiatedByFrame:(WKFrameInfo*)info completionHandler:(void (^)(NSArray<NSURL *> *))done {
    NSOpenPanel *p=[NSOpenPanel openPanel];p.allowsMultipleSelection=parameters.allowsMultipleSelection;[p beginSheetModalForWindow:window completionHandler:^(NSModalResponse r){done(r==NSModalResponseOK?p.URLs:nil);}];
}
-(void)emit:(NSString *)name value:(id)data {
    if(seatNumber){
        if([name isEqual:@"onStudioEngine"])[relay emit:@"onLabPacket" value:@{@"lane":@(seatNumber),@"packet":data}];
        return;
    }
    [web evaluateJavaScript:[NSString stringWithFormat:@"window.%@ && window.%@(%@)",name,name,json(data)] completionHandler:nil];
}
-(void)invalidateEngineMove {
    [self forgetSearch];
    // 工作台可以在原窗口上重启引擎。只废弃旧搜索的凭据，保留热键和已发送局面的去重记录。
    if(engineSession||!engine){
        ++inputEpoch;verifiedKey=nil;verifiedFrame=nil;
    }else [self cancelMove:@"引擎已退出"];
    lastBest=nil;lastFen=nil;acceptingBest=NO;
}
-(void)killEngine {
    [self invalidateEngineMove];
    pipeOut.fileHandleForReading.readabilityHandler=nil;
    if (engine.running) [engine terminate];
    pipeIn=nil;pipeOut=nil;engine=nil;
}
-(NSString *)launchEngine:(NSDictionary*)options {
    [self killEngine];
    profile=Engines::select(options[@"model"],[options[@"variant"] isEqual:@"xiangqi"]);
    if(!profile)return @"当前棋种不支持此引擎";
    engineSession=[options[@"session"] isKindOfClass:NSString.class]?options[@"session"]:nil;
    NSString *binary=@(profile->binary);
    if(profile->net[0]&&![NSFileManager.defaultManager fileExistsAtPath:resource(@(profile->net))])return @"引擎的配套评估网络缺失，请重新安装";
    engine=[NSTask new];
    engine.executableURL=[NSBundle.mainBundle.bundleURL URLByAppendingPathComponent:[@"Contents/MacOS" stringByAppendingPathComponent:binary]];
    engine.currentDirectoryURL=Engines::is(profile,"pika-next")?[NSBundle.mainBundle.resourceURL URLByAppendingPathComponent:@"Latest"]:NSBundle.mainBundle.resourceURL;
    eyeTime=nil;
    pipeIn=[NSPipe pipe];pipeOut=[NSPipe pipe];pending=[NSMutableData data];
    engine.standardInput=pipeIn;engine.standardOutput=pipeOut;engine.standardError=NSFileHandle.fileHandleWithNullDevice;
    __weak JieApp *weak=self;
    pipeOut.fileHandleForReading.readabilityHandler=^(NSFileHandle *fd){
        NSData *bytes=fd.availableData;
        if(!bytes.length)fd.readabilityHandler=nil;
        asyncMain(^{[weak receive:bytes from:fd];});
    };
    NSError *err=nil;
    if(![engine launchAndReturnError:&err])return err.localizedDescription;
    return nil;
}
-(void)receive:(NSData*)bytes from:(NSFileHandle*)fd {
    if(fd!=pipeOut.fileHandleForReading)return;
    if(!bytes.length){[self invalidateEngineMove];if(engineSession)[self emit:@"onStudioEngine" value:@{@"id":engineSession,@"exited":@YES}];
        else [self emit:@"onPikaExit" value:@1];return;}
    [pending appendData:bytes];
    // UCI 的一行可能跨越多次管道读取，完整切分后再交给界面。
    const char *p=(const char *)pending.bytes;
    NSUInteger start=0;
    for(NSUInteger i=0;i<pending.length;i++){
        if(p[i]!='\n')continue;
        NSString *line=[[NSString alloc]initWithBytes:p+start length:i-start encoding:NSUTF8StringEncoding];start=i+1;
        line=Engines::response(profile,line,eyeTime);
        if([line hasPrefix:@"bestmove "] && acceptingBest){
            lastBest=[line componentsSeparatedByString:@" "][1];acceptingBest=NO;
        }
        if(line.length && ![line hasPrefix:@"option name Debug Log File "] && ![line hasPrefix:@"option name EvalFile "]){
            if(engineSession){
                // 输出包带上本次尝试的代号。已排队发给 WebView 的旧消息不能写入下一轮结果。
                NSDictionary *packet=searchTask?@{@"id":engineSession,@"text":line,@"task":searchTask,@"attempt":@(searchAttempt)}:@{@"id":engineSession,@"text":line};
                [self emit:@"onStudioEngine" value:packet];
            }
            else [self emit:@"onPikaLine" value:line];
        }
    }
    if(start)[pending replaceBytesInRange:NSMakeRange(0,start) withBytes:NULL length:0];
}
-(void)status:(NSString*)state message:(NSString*)msg {
    [self emit:@"onScanStatus" value:@{@"state":state,@"message":msg?:@"",@"label":source?:@"",@"session":@(sourceSession)}];
}
-(void)pick:(id)sender {
    [self cancelMove:@"正在切换窗口"];[self stopNext:@"正在切换窗口"];
    SCContentSharingPicker *picker=SCContentSharingPicker.sharedPicker;
    SCContentSharingPickerConfiguration *config=[SCContentSharingPickerConfiguration new];
    config.allowedPickerModes=SCContentSharingPickerModeSingleWindow;
    config.excludedWindowIDs=@[@(window.windowNumber)];
    config.allowsChangingSelectedContent=NO;
    picker.defaultConfiguration=config;picker.active=YES;
    [picker presentPickerUsingContentStyle:SCShareableContentStyleWindow];
}
-(void)contentSharingPicker:(SCContentSharingPicker *)picker didUpdateWithFilter:(SCContentFilter *)filter forStream:(SCStream *)s {
    asyncMain(^{[self begin:filter];});
}
-(void)contentSharingPicker:(SCContentSharingPicker *)picker didCancelForStream:(SCStream *)s {
    asyncMain(^{if(!self->stream)picker.active=NO;});
}
-(void)contentSharingPickerStartDidFailWithError:(NSError *)err {
    asyncMain(^{[self status:@"warning" message:err.localizedDescription];});
}
-(void)endScan:(id)sender {
    ++streamRepair;selectedFilter=nil;observedRect=CGRectZero;streamAttempts=0;waitingForVisible=NO;
    [self resetSamples];
    [self cancelMove:@"共享结束"];[self stopNext:@"共享结束"];referenceImage=nil;referenceKey=nil;
    ++version;
    [self finishWindowFrame:NULL time:0];
    mirrorID=0;mirrorPID=0;mirrorConfig=nil;
    SCStream *old=stream;stream=nil;
    [old stopCaptureWithCompletionHandler:nil];
    SCContentSharingPicker.sharedPicker.active=NO;
    if(latest){CGImageRelease(latest);latest=NULL;}
    changed=NO;repeats=0;paused=NO;manual=CGRectZero;source=nil;
    ++sourceSession;suspended=NO;
    [self status:@"off" message:@""];
}
-(void)begin:(SCContentFilter*)filter {
    [self resetSamples];
    [self cancelMove:@"已切换窗口"];[self stopNext:@"已切换窗口"];referenceImage=nil;referenceKey=nil;
    // 系统选择器只授权一个窗口，不读取整个桌面。
    if(filter.style!=SCShareableContentStyleWindow){[self status:@"warning" message:@"请选择单个窗口"];return;}
    ++version;
    [self finishWindowFrame:NULL time:0];
    if(stream)[stream stopCaptureWithCompletionHandler:nil];
    if(latest){CGImageRelease(latest);latest=NULL;}
    changed=NO;paused=NO;manual=CGRectZero;repeats=0;
    ++sourceSession;lastSignal=signalCheck=CACurrentMediaTime();suspended=NO;
    source=@"已选窗口";
    mirrorID=0;mirrorPID=0;
    if(@available(macOS 15.2,*)){
        SCWindow *selected=filter.includedWindows.firstObject;
        source=selected.owningApplication.applicationName?:source;
        if(filter.includedWindows.count==1){
            mirrorID=selected.windowID;
            mirrorPID=selected.owningApplication.processID;
        }
    }
    ++streamRepair;streamAttempts=silentRefreshes=0;geometryEpoch=0;observedRect=CGRectZero;selectedFilter=filter;
    waitingForVisible=NO;
    NSSize size=filter.contentRect.size;
    double scale=MIN(MAX(1.,filter.pointPixelScale),1800./MAX(1.,MAX(size.width,size.height)));
    SCStreamConfiguration *cfg=[SCStreamConfiguration new];
    cfg.width=MAX(2,((int)(size.width*scale))&~1);
    cfg.height=MAX(2,((int)(size.height*scale))&~1);
    cfg.minimumFrameInterval=CMTimeMake(1,streamRate);
    cfg.queueDepth=3;cfg.showsCursor=NO;cfg.capturesAudio=NO;
    cfg.ignoreShadowsSingleWindow=YES;cfg.pixelFormat=kCVPixelFormatType_32BGRA;
    cfg.preservesAspectRatio=YES;mirrorConfig=cfg;
    stream=[[SCStream alloc]initWithFilter:filter configuration:cfg delegate:self];
    SCStream *active=stream;
    NSError *e=nil;
    if(![active addStreamOutput:self type:SCStreamOutputTypeScreen sampleHandlerQueue:dispatch_get_main_queue() error:&e]){
        [self endScan:nil];[self status:@"warning" message:e.localizedDescription];return;
    }
    [self status:@"live" message:@"正在定位棋盘…"];
    [active startCaptureWithCompletionHandler:^(NSError *err){
        if(err)asyncMain(^{[self streamFailed:active error:err];});
    }];
}
-(void)stream:(SCStream*)s didStopWithError:(NSError*)e {
    asyncMain(^{[self streamFailed:s error:e];});
}
-(void)stream:(SCStream*)s didOutputSampleBuffer:(CMSampleBufferRef)sampleBuffer ofType:(SCStreamOutputType)type {
    if(s!=stream || type!=SCStreamOutputTypeScreen)return;
    lastSignal=CACurrentMediaTime();
    auto arr=(__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(sampleBuffer,false);
    NSNumber *state=arr.firstObject[SCStreamFrameInfoStatus];
    if(!state)return;
    NSInteger status=state.integerValue;
    if(status==SCFrameStatusStopped){
        [self endScan:nil];
        [self status:@"warning" message:@"共享已结束，请重新选择窗口"];return;
    }
    if(status==SCFrameStatusBlank || status==SCFrameStatusSuspended){
        if(suspended)return;
        suspended=YES;
        if(latest){CGImageRelease(latest);latest=NULL;}
        [self resetSamples];
        // 只有原共享流仍在时才允许恢复。撤掉旧坐标与模板候选，保留开关和已发送手的记录。
        [self pauseInputForSignal];
        if(!paused)[self status:@"warning" message:@"窗口画面不可用，请恢复窗口或检查投屏"];
        ++version;[self finishWindowFrame:NULL time:0];return;
    }
    if(status!=SCFrameStatusComplete && status!=SCFrameStatusStarted)return;
    CVPixelBufferRef px=CMSampleBufferGetImageBuffer(sampleBuffer);if(!px)return;
    CIImage *src=[CIImage imageWithCVPixelBuffer:px];
    CGImageRef image=[ci createCGImage:src fromRect:src.extent];
    if(!image)return;
    if(latest)CGImageRelease(latest);
    latest=image;changed=YES;repeats=0;suspended=NO;streamAttempts=0;silentRefreshes=0;
    ++captureSequence;
    lastCapture=CACurrentMediaTime();
    if(waitingFrame){
        // 按采集时间剔除已在主队列中排队的旧帧。空闲通知没有像素，不能当成新截图。
        double pts=CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sampleBuffer));
        double now=CACurrentMediaTime();
        if(pts>=requestedAt && pts<=now+.05 && now-requestedAt<=.85)
            [self finishWindowFrame:image time:pts];
    }
}
// 始终使用系统选择器交付的单窗口共享流。单独启动截图会触发另一项录屏权限检查。
// 取帧、完成和超时都在主队列串行执行，旧请求的计时器不能结束下一次取帧。
-(void)finishWindowFrame:(CGImageRef)image time:(double)time {
    if(!waitingFrame)return;
    WindowFrameReply completion=waitingFrame;
    waitingFrame=nil;
    if(fastRefresh){
        fastRefresh=NO;
        mirrorConfig.minimumFrameInterval=CMTimeMake(1,streamRate);
        [stream updateConfiguration:mirrorConfig completionHandler:nil];
    }
    completion(image,time);
}
-(void)nextWindowFrame:(WindowFrameReply)completion {
    if(!stream || !mirrorConfig || paused || !latest || waitingFrame){completion(NULL,0);return;}
    NSUInteger serial=++frameRequest;
    requestedAt=CACurrentMediaTime();
    waitingFrame=[completion copy];
    // 优先等自然送帧。棋盘静止时短暂提升原共享流的采样率，收到一帧或超时即恢复。
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,220*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        if(!self->waitingFrame || serial!=self->frameRequest)return;
        self->fastRefresh=YES;
        self->mirrorConfig.minimumFrameInterval=CMTimeMake(1,MAX(16,self->streamRate+4));
        [self->stream updateConfiguration:self->mirrorConfig completionHandler:nil];
    });
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,850*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        if(serial==self->frameRequest)[self finishWindowFrame:NULL time:0];
    });
}
-(void)pauseInputForSignal {
    ++inputEpoch;++seriesEpoch;
    verifiedKey=nil;verifiedFrame=nil;
    matchAt=0;lastProbeSequence=matchSequence=0;
    if(!engineSession&&armedKey)[self cancelMove:@"投屏暂时不可用"];
}
-(void)retryScan {
    if(!stream || paused || !latest || waitingFrame || inputInFlight || continueBusy ||
       (matchAt&&CACurrentMediaTime()-matchAt<2.5))return;
    int token=version.load();
    [self nextWindowFrame:^(CGImageRef image,double time){
        if(!image||token!=self->version.load() || !self->stream || self->paused || !self->latest)return;
        // 刷新只要求下一次推理跳过缓存。切换版本号会误撤销并发的选子与落子。
        self->forceScan=YES;
        self->changed=YES;self->repeats=1;
        [self scan];
    }];
}
-(void)scan {
    [self syncStreamGeometry];
    // 静止窗口仍有空闲信号。只有整个流沉默才做一次有限的原窗口刷新，不擅自切换目标。
    if(stream && !paused && !suspended && latest && !waitingFrame &&
       silentRefreshes<2&&CACurrentMediaTime()-lastSignal>3 && CACurrentMediaTime()-signalCheck>5){
        ++silentRefreshes;
        signalCheck=CACurrentMediaTime();
        [self pauseInputForSignal];
        [self emit:@"onStreamLag" value:@(sourceSession)];
        [self retryScan];
    }
    if(paused || busy || !latest || (!changed && repeats<=0))return;
    if(!changed)--repeats;
    changed=NO;busy=YES;
    int token=version.load(); CGRect region=manual; BOOL live=(stream!=nil),refresh=forceScan;forceScan=NO;
    NSUInteger frameID=captureSequence;
    NSInteger reader=skin;
    double started=CACurrentMediaTime(),sampleTime=lastCapture;
    // 重开同一题时盘面可能完全相同。最后一步点击后，另用新画面确认结算按钮已经消失。
    NSString *ended=awaitingGame&&continueIndex&&lastSeriesIndex<continueSteps.count&&
        sampleTime>activatedAt+.55?continueKey:nil;
    NSDictionary *target=ended?continueSteps[lastSeriesIndex]:nil;
    CGImageRef image=CGImageRetain(latest);
    dispatch_async(inference,^{
        @autoreleasepool {
            NSDictionary *frame;
            BOOL reused=NO,cleared=NO;
            try {
                if(!self->detector) self->detector=std::make_unique<Detector>(resource(@"jieqi.onnx").fileSystemRepresentation,resource(@"classifier.onnx").fileSystemRepresentation,resource(@"pieces.onnx").fileSystemRepresentation,resource(@"pose.onnx").fileSystemRepresentation,resource(@"xiangqi.onnx").fileSystemRepresentation);
                double now=CACurrentMediaTime();
                frame=live&&!refresh&&!target?self->cache.reuse(image,token,now):nil;
                // 棋面发生变化后，连续两张不同的实际画面各做一次推理，稳定期才复用缩略图缓存。
                if(self->confirmCache && frame){frame=nil;self->confirmCache=NO;}
                else if(!frame)self->confirmCache=YES;
                reused=frame!=nil;
                if(!frame){
                    frame=scanFrame(*self->detector,image,region,reader);
                    if(live)self->cache.save(image,frame,token,now);
                }
                if(target&&frame&&!frame[@"error"])cleared=!ContinueControl::locate(target,image).found;
            } catch(const std::exception &e) {frame=@{@"error":@"识别模块加载失败，请检查模型文件"};NSLog(@"%s",e.what());}
            asyncMain(^{
                self->busy=NO;
                if(token==self->version.load() && !self->paused){
                    // 区分同一截图的重复解码和独立新帧，防止一张模糊图凭缓存累积置信度。
                    NSMutableDictionary *packet=[[self registerSample:frame image:image] mutableCopy];
                    packet[@"sequence"]=@(frameID);packet[@"session"]=@(self->sourceSession);
                    packet[@"cached"]=@(reused);
                    packet[@"geometry"]=@(self->geometryEpoch);
                    packet[@"window"]=@(self->mirrorID);
                    if(cleared&&[ended isEqual:self->continueKey]&&self->awaitingGame)packet[@"seriesClear"]=@YES;
                    packet[@"cost"]=@(lround((CACurrentMediaTime()-started)*1000));
                    packet[@"age"]=@(live?lround((CACurrentMediaTime()-sampleTime)*1000):0);
                    [self emit:@"onScanBoxes" value:packet];
                }
                CGImageRelease(image);
            });
        }
    });
}
-(void)photo:(NSImage*)picture {
    CGImageRef cg=[picture CGImageForProposedRect:nil context:nil hints:nil];
    if(!cg){[self status:@"warning" message:@"没有可识别的图片"];return;}
    [self endScan:nil];source=@"图片";latest=CGImageRetain(cg);changed=YES;
    [self status:@"image" message:@"正在识别图片…"];[self scan];
}
-(void)openImage:(id)sender {
    NSOpenPanel *p=[NSOpenPanel openPanel];p.allowedContentTypes=@[UTTypeImage];
    [p beginSheetModalForWindow:window completionHandler:^(NSModalResponse r){
        if(r==NSModalResponseOK)[self photo:[[NSImage alloc]initWithContentsOfURL:p.URL]];
    }];
}
-(void)pasteImage:(id)sender {[self photo:[[NSImage alloc]initWithPasteboard:NSPasteboard.generalPasteboard]];}
-(void)engineCommand:(NSDictionary*)a reply:(Reply)reply {
    NSString *op=a[@"op"];
    if([op isEqual:@"start"]){reply(@YES,[self launchEngine:a]);return;}
    if(([op isEqual:@"send"]||[op isEqual:@"stop"]) && a[@"session"] && ![a[@"session"] isEqual:engineSession]){
        reply(nil,@"引擎会话已变化");return;
    }
    if([op isEqual:@"stop"])[self killEngine];
    else if([op isEqual:@"send"]){
        NSString *cmd=a[@"text"];
        if(!engine.running || ![cmd isKindOfClass:NSString.class] || cmd.length>65536 || [cmd rangeOfCharacterFromSet:NSCharacterSet.newlineCharacterSet].location!=NSNotFound ||
            [cmd rangeOfString:@"^(uci|ucinewgame|isready|quit|go|stop|position|setoption|ponderhit|banmoves)( |$)" options:NSRegularExpressionSearch].location==NSNotFound ||
            [cmd rangeOfString:@"^setoption +name +(Debug Log File|EvalFile)" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].location!=NSNotFound){
            reply(nil,@"无效引擎指令");return;
        }
        NSDictionary *timing=nil;
        if(engineSession&&[cmd hasPrefix:@"go "]){
            timing=a[@"timing"];
            if(![timing isKindOfClass:NSDictionary.class]||![timing[@"task"]isKindOfClass:NSString.class]||
               ![timing[@"role"]isKindOfClass:NSString.class]||[timing[@"task"]length]>100||
               ![timing[@"task"]length]){reply(nil,@"缺少有效的搜索代号");return;}
        }
        if([cmd hasPrefix:@"position fen "]){
            [self forgetSearch];
            lastFen=[cmd substringFromIndex:13];lastBest=nil;acceptingBest=NO;
        }else if([cmd hasPrefix:@"go "]){
            acceptingBest=YES;lastBest=nil;
        }else if([cmd isEqual:@"stop"] || [cmd isEqual:@"ucinewgame"] || [cmd isEqual:@"quit"]){
            // 提前结束当前思考仍需等引擎返回 bestmove。切换局面和取消搜索则撤销旧推荐。
            BOOL finish=[cmd isEqual:@"stop"]&&[a[@"finish"]boolValue]&&engineSession&&[a[@"session"] isEqual:engineSession];
            if([cmd isEqual:@"stop"]&&a[@"task"]&&![searchTask isEqual:a[@"task"]]){
                reply(@YES,nil);return;
            }
            if(finish&&[a[@"now"]boolValue])earliestAction=MAX(handStart,handMinimum);
            BOOL received=lastBest!=nil;
            if(!finish){acceptingBest=NO;lastBest=nil;}
            // 已经收过终值的引擎在空闲时不能再次 stop，避免多余回包跨入下一任务。
            if([cmd isEqual:@"stop"]&&engineSession){
                if(searchStopSent||received){reply(@YES,nil);return;}
                searchStopSent=YES;
            }
        }
        if([cmd hasPrefix:@"go "])eyeTime=nil;
        cmd=Engines::command(profile,cmd);
        if(!cmd){reply(nil,@"当前引擎无法读取该局面");return;}
        if(!cmd.length){reply(@YES,nil);return;}
        @try{[pipeIn.fileHandleForWriting writeData:[[cmd stringByAppendingString:@"\n"] dataUsingEncoding:NSUTF8StringEncoding]];}
        @catch(NSException *e){reply(nil,@"引擎已停止");return;}
        if(timing){reply([self beginTiming:timing],nil);return;}
    }
    reply(@YES,nil);
}
-(void)userContentController:(WKUserContentController*)ctl didReceiveScriptMessage:(WKScriptMessage*)m replyHandler:(Reply)reply {
    if(!m.frameInfo.mainFrame || ![m.frameInfo.request.URL isFileURL] || ![m.body isKindOfClass:NSDictionary.class]){reply(nil,@"不支持的来源");return;}
    NSDictionary *a=m.body;NSString *op=a[@"op"];
    if([op isEqual:@"bookPick"]){[self openBookFile:reply];return;}
    if([op isEqual:@"bookLookup"]){[self queryBookFile:a reply:reply];return;}
    if([op isEqual:@"cloudLookup"]){[self queryCloudBook:a reply:reply];return;}
    if([op isEqual:@"cloudCancel"]){[cloudTask cancel];cloudTask=nil;reply(@YES,nil);return;}
    if([op isEqual:@"thermal"]){reply([self thermalLevel],nil);return;}
    if([op isEqual:@"readMove"]){
        NSString *phrase=a[@"text"];
        if(![phrase isKindOfClass:NSString.class]||phrase.length>48){reply(nil,@"播报内容超长");return;}
        if(!narrator)narrator=[AVSpeechSynthesizer new];
        if(narrator.speaking)[narrator stopSpeakingAtBoundary:AVSpeechBoundaryImmediate];
        if(phrase.length){
            AVSpeechUtterance *voice=[AVSpeechUtterance speechUtteranceWithString:phrase];
            voice.voice=[AVSpeechSynthesisVoice voiceWithLanguage:@"zh-CN"];
            [narrator speakUtterance:voice];
        }
        reply(@YES,nil);return;
    }
    if([op isEqual:@"returnToSource"]){
        if(!stream||(!armedKey&&!continueKey)||[a[@"session"] unsignedIntegerValue]!=sourceSession||
            CGRectIsEmpty(visibleBounds(mirrorID,mirrorPID))){reply(nil,@"原窗口暂不可见");return;}
        [self focusSource];reply(@YES,nil);return;
    }
    if([op isEqual:@"compact"]){
        if(![self setCompactBoard:[a[@"value"] boolValue]]){reply(nil,@"请先退出全屏再切换悬浮棋盘");return;}
        reply(@(compactWindow),nil);return;
    }
    if([op isEqual:@"samples"]){
        if(a[@"enabled"]){
            collecting=[a[@"enabled"] boolValue];
            [NSUserDefaults.standardUserDefaults setBool:collecting forKey:@"CollectBoardSamples"];
            sampleNotice=@"";
            if(collecting){changed=YES;repeats=1;}
        }
        if(!sampleWriting)[self countSamples];
        reply([self sampleStatus],nil);return;
    }
    if([op isEqual:@"sample"]){reply(@([self writeSample:a manual:[a[@"manual"] boolValue]]),nil);return;}
    if([op isEqual:@"showSamples"]||[op isEqual:@"showArchive"]){
        NSURL *dir=[self samplesDirectory];
        if([op isEqual:@"showArchive"])dir=SampleStore::archive(dir);
        [NSFileManager.defaultManager createDirectoryAtURL:dir withIntermediateDirectories:YES attributes:@{NSFilePosixPermissions:@0700} error:nil];
        [NSWorkspace.sharedWorkspace openURL:dir];reply(@YES,nil);return;
    }
    if([op hasPrefix:@"series"]){[self nextCommand:op options:a reply:reply];return;}
    if([op isEqual:@"controlState"]){reply(accessState(),nil);return;}
    if([op isEqual:@"controlRequest"]){
        requestControl([a[@"method"] isEqual:@"ax"]);reply(accessState(),nil);return;
    }
    if([op isEqual:@"showApp"]){
        [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[NSBundle.mainBundle.bundleURL]];
        reply(@YES,nil);return;
    }
    if([op isEqual:@"androidDevices"]){
        if(!AndroidInput::tool()){reply(nil,@"请先安装 Android 平台工具 adb");return;}
        dispatch_async(inputQueue,^{
            @autoreleasepool{
                NSArray *found=AndroidInput::connected();
                asyncMain(^{
                    self->permittedDevices=[NSSet setWithArray:[found valueForKey:@"serial"]];
                    reply(found,nil);
                });
            }
        });
        return;
    }
    if([op isEqual:@"arm"]){[self arm:a reply:reply];return;}
    if([op isEqual:@"holdMove"]||[op isEqual:@"resumeMove"]){
        [self changeRound:op options:a reply:reply];return;
    }
    if([op isEqual:@"disarm"]){[self cancelMove:nil];reply(@YES,nil);return;}
    if([op isEqual:@"previewMove"]){[self previewMove:a reply:reply];return;}
    if([op isEqual:@"recheck"]){[self recheck:a reply:reply];return;}
    if([op isEqual:@"play"]){[self play:a reply:reply];return;}
    if([op isEqual:@"reviewHand"]){[self reviewHand:a reply:reply];return;}
    if([op isEqual:@"landHand"]){[self landHand:a reply:reply];return;}
    if([op isEqual:@"closeHand"]){[self closeHand:a reply:reply];return;}
    if([op isEqual:@"privacy"]){
        [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:@"x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"]];
        reply(@YES,nil);return;
    }
    if([op isEqual:@"claimSearch"]){
        // 单步提交须在用户看到终值、单独授权之后绑定同一任务，仍走完整的新帧复核和去重流程。
        BOOL valid=[searchRole isEqual:@"read"]&&[a[@"key"]isEqual:armedKey]&&[a[@"task"]isEqual:searchTask]&&
            [a[@"fen"]isEqual:lastFen]&&[a[@"move"]isEqual:lastBest]&&!acceptingBest&&!moveHeld&&stream&&!paused;
        if(valid){searchRole=@"move";searchArm=armedKey;earliestAction=CACurrentMediaTime();}
        reply(@{@"ready":@(valid)},nil);return;
    }
    if([op isEqual:@"promoteSearch"]){reply(@{@"ready":@([self promoteSearch:a])},nil);return;}
    if([@[@"start",@"send",@"stop"] containsObject:op]){
        if(!a[@"lane"]){[self engineCommand:a reply:reply];return;}
        NSInteger seat=[a[@"lane"]integerValue];
        if((seat!=1&&seat!=2)||![a[@"session"]isKindOfClass:NSString.class]||
           ([a[@"text"]hasPrefix:@"go "]&&![@[@"compare",@"league"]containsObject:a[@"timing"][@"role"]])){
            reply(nil,@"独立引擎只允许分析与本地对局");return;
        }
        JieApp *target=seat==1?firstSeat:secondSeat;
        if(!target){
            target=[JieApp new];target->relay=self;target->seatNumber=seat;
            if(seat==1)firstSeat=target;else secondSeat=target;
        }
        [target engineCommand:a reply:reply];
        return;
    }
    if([op isEqual:@"copy"]){
        [NSPasteboard.generalPasteboard clearContents];[NSPasteboard.generalPasteboard setString:a[@"text"] forType:NSPasteboardTypeString];
    } else if([op isEqual:@"paste"]){reply([NSPasteboard.generalPasteboard stringForType:NSPasteboardTypeString]?:@"",nil);return;}
    else if([op isEqual:@"pick"])[self pick:nil];
    else if([op isEqual:@"photo"])[self openImage:nil];
    else if([op isEqual:@"clip"])[self pasteImage:nil];
    else if([op isEqual:@"end"])[self endScan:nil];
    else if([op isEqual:@"retry"])[self retryScan];
    else if([op isEqual:@"reader"]){
        NSInteger next=[a[@"skin"] integerValue];
        NSInteger hz=[a[@"hz"] integerValue];
        if(next<0||next>3||hz<6||hz>12){reply(nil,@"识别方案不受支持");return;}
        if(skin!=next || streamRate!=hz){
            [self cancelMove:@"识别参数已变化"];
            ++version;[self finishWindowFrame:NULL time:0];
            skin=next;streamRate=hz;changed=YES;repeats=1;
            if(stream){
                mirrorConfig.minimumFrameInterval=CMTimeMake(1,hz);
                [stream updateConfiguration:mirrorConfig completionHandler:nil];
            }
        }
    }
    else if([op isEqual:@"pause"]){
        // 录制模板只暂缓本手，依然绑定同一窗口。用户主动暂停或重新标定时撤销授权。
        if([a[@"temporary"]boolValue]&&armedKey&&[a[@"session"]unsignedIntegerValue]==sourceSession){
            if(inputInFlight){reply(nil,@"正在完成本手，请稍后重试");return;}
            [self holdMove];
        }else [self cancelMove:@"已暂停自动走棋"];
        [self stopNext:@"已暂停跟随"];
        paused=[a[@"value"] boolValue];++version;
        [self finishWindowFrame:NULL time:0];
        if(!paused){changed=YES;repeats=1;}
    } else if([op isEqual:@"preview"]){
        if(!latest){reply(nil,@"还没收到画面");return;}
        reply(dataURL(latest),nil);return;
    } else if([op isEqual:@"region"]){
        [self cancelMove:@"识别区域已改变"];[self stopNext:@"识别区域变化"];
        NSArray *q=a[@"rect"];
        if(q.count==4){
            CGRect box=CGRectMake([q[0] doubleValue],[q[1] doubleValue],[q[2] doubleValue],[q[3] doubleValue]);
            if(!CGRectContainsRect(CGRectMake(0,0,1.00001,1.00001),box)||box.size.width<.06||box.size.height<.06){
                reply(nil,@"选区超出画面或过小");return;
            }
            manual=box;
        }
        else manual=CGRectZero;
        ++version;[self finishWindowFrame:NULL time:0];
        paused=NO;changed=YES;repeats=stream?1:0;
    } else if([op isEqual:@"save"]){
        NSSavePanel *p=[NSSavePanel savePanel];p.nameFieldStringValue=a[@"name"];
        [p beginSheetModalForWindow:window completionHandler:^(NSModalResponse r){
            if(r!=NSModalResponseOK){reply(@"",nil);return;}
            NSString *text=a[@"text"];
            NSData *data=([a[@"png"] boolValue]||[a[@"binary"] boolValue])?[[NSData alloc]initWithBase64EncodedString:[text componentsSeparatedByString:@","].lastObject options:0]:[text dataUsingEncoding:NSUTF8StringEncoding];
            NSError *err=nil;
            if([data writeToURL:p.URL options:NSDataWritingAtomic error:&err])reply(p.URL.path,nil);
            else reply(nil,err.localizedDescription?:@"无法写入文件");
        }];
        return;
    } else if([op isEqual:@"url"]){
        NSURL *u=[NSURL URLWithString:a[@"url"]];if([u.scheme isEqual:@"https"])[NSWorkspace.sharedWorkspace openURL:u];
    }
    reply(@YES,nil);
}
@end
int main(int argc, const char *argv[]){
    @autoreleasepool{
        // 仅从应用自身核对系统是否承认授权，不弹权限提示、不读取屏幕、不启动任何引擎。
        if(argc==2 && !strcmp(argv[1],"--check-control")){
            puts(json(accessState()).UTF8String);
            return 0;
        }
        NSApplication *a=NSApplication.sharedApplication;
        JieApp *d=[JieApp new];a.delegate=d;
        [a setActivationPolicy:NSApplicationActivationPolicyRegular];
        [a run];
    }
    return 0;
}
