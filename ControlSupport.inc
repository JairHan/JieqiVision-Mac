// 走棋和续盘共用一枚紧急停止热键。最后一个开关关闭时才释放。
-(BOOL)reservePanic {
    if(panicKey)return YES;
    EventHotKeyID hid={panicID,1};
    BOOL ok=panicHandler && RegisterEventHotKey(kVK_ANSI_Period,controlKey|optionKey,hid,GetApplicationEventTarget(),0,&panicKey)==noErr;
    // 用户启用自动操作期间维持回读和急停响应，不禁止系统按用户设置休眠。
    if(ok&&!playingActivity)playingActivity=[NSProcessInfo.processInfo beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep reason:@"核对本手回执及续盘状态"];
    return ok;
}
-(void)releasePanic {
    if(!armedKey&&!continueKey&&panicKey){ UnregisterEventHotKey(panicKey);panicKey=NULL;
        if(playingActivity)[NSProcessInfo.processInfo endActivity:playingActivity];
        playingActivity=nil;
    }
}
-(void)focusSource {
    NSRunningApplication *app=[NSRunningApplication runningApplicationWithProcessIdentifier:mirrorPID];
    if(NSApp.isActive && app && !app.isActive){
        [NSApp yieldActivationToApplication:app];
        [app activateWithOptions:0];
    }
}
// 只有兼容鼠标和控件按下依赖前台。窗口定向事件由系统按选定的进程与窗口号分派。
-(BOOL)usesWindowEvents {
    return [inputRoute isEqual:@"window"];
}
-(BOOL)inputUnavailable {
    return ![self usesWindowEvents]&&NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier!=mirrorPID;
}
-(BOOL)sendBoardPoint:(CGPoint)pt bounds:(CGRect)rect {
    if([self usesWindowEvents])return postWindowClick(pt,mirrorID,mirrorPID,rect);
    if([inputRoute isEqual:@"ax"])return pressSquare(pt,mirrorPID,MIN(rect.size.width,rect.size.height)*.19);
    return [inputRoute isEqual:@"mouse"]&&postClick(pt);
}
-(NSString *)inputError:(NSString *)route {
    if([route isEqual:@"adb"])return nil;
    if([route isEqual:@"ax"]){
        if(!AXIsProcessTrusted())return @"此版本尚未获得辅助功能授权，请点「权限检测」";
    }else if(!CGPreflightPostEventAccess()){
        return AXIsProcessTrusted()?@"辅助功能已开，当前进程尚未取得事件投递权限。请按 ⌘Q 退出棋眸并重新打开":@"辅助功能授权尚未对当前程序生效，请点「权限检测」";
    }
    return nil;
}
-(void)bindPhone:(NSDictionary *)args reply:(Reply)reply {
    NSString *device=args[@"serial"];
    if(!AndroidInput::validID(device)||![permittedDevices containsObject:device]){
        reply(nil,@"请先检测并选择已授权的安卓设备");return;
    }
    const int token=version.load(), guard=inputEpoch.load();
    dispatch_async(inputQueue,^{
        @autoreleasepool{
            NSString *focus=AndroidInput::focus(device);
            asyncMain(^{
                if(!focus||token!=self->version.load()||guard!=self->inputEpoch.load()||!self->stream||self->paused){
                    reply(nil,@"无法绑定安卓前台窗口，请检查 USB 调试授权和手机画面");return;
                }
                self->phoneSerial=device;self->phoneFocus=focus;
                [self finishArm:args reply:reply];
            });
        }
    });
}
-(void)checkPhone:(NSDictionary *)args bounds:(CGRect)bounds reply:(Reply)reply {
    NSString *device=phoneSerial,*focus=phoneFocus;
    const int token=version.load(),guard=inputEpoch.load();
    const NSInteger reader=skin;
    const double requested=CACurrentMediaTime();
    dispatch_async(inputQueue,^{
        @autoreleasepool {
            CGImageRef frame=guard==self->inputEpoch.load()?AndroidInput::copyScreenshot(device,focus):nullptr;
            if(!frame){
                // 截图传输偶尔超时；必须确认仍是同一设备、同一前台应用才按临时缺帧处理。
                BOOL same=guard==self->inputEpoch.load()&&[AndroidInput::focus(device) isEqual:focus];
                asyncMain(^{
                    if(same&&guard==self->inputEpoch.load())reply(@{@"retry":@YES,@"waiting":@YES,@"reason":@"等待手机新画面"},nil);
                    else reply(nil,@"手机窗口或连接已改变，未触控");
                });
                return;
            }
            dispatch_async(self->inference,^{
                @autoreleasepool {
                    NSDictionary *fresh=nil;
                    try{
                        // 手机原图和投屏的边距可能完全不同，按手机自身坐标重新定位。
                        if(self->detector && token==self->version.load() && guard==self->inputEpoch.load())
                            fresh=scanFrame(*self->detector,frame,CGRectZero,reader,true);
                    }catch(const std::exception &e){NSLog(@"手机画面复核失败");}
                    CGRect screen=CGRectMake(0,0,CGImageGetWidth(frame),CGImageGetHeight(frame));
                    CGImageRelease(frame);
                    asyncMain(^{
                        if(!fresh||fresh[@"error"]||token!=self->version.load()||guard!=self->inputEpoch.load()||
                           ![self boundToEngine:args]||CACurrentMediaTime()-requested>2.4){
                            reply(@{@"retry":@YES,@"reason":@"等待清晰的手机画面"},nil);return;
                        }
                        self->verifiedKey=NSUUID.UUID.UUIDString;
                        self->verifiedBounds=bounds;self->phoneScreen=screen;
                        self->verifiedFrame=fresh;self->verifiedTime=requested;
                        reply(@{@"ticket":self->verifiedKey,@"frame":fresh},nil);
                    });
                }
            });
        }
    });
}
-(void)sendPhone:(ClickPair)pair window:(CGRect)rect move:(NSDictionary*)args reply:(Reply)reply {
    const int token=version.load(), guard=inputEpoch.load();
    NSString *device=phoneSerial,*focus=phoneFocus;
    const double stamp=verifiedTime;
    const NSInteger gap=MAX(140,MIN(550,[args[@"gap"] integerValue]));
    // 只有同一设备、同一活动窗口、同一着法的一次性凭据可以发出两次触控。
    // 两次之间可紧急停止。任何失败都不自动重发，避免在别的界面补点。
    dispatch_async(inputQueue,^{
        for(int i=0;i<2;i++)@autoreleasepool{
            if(i)[NSThread sleepForTimeInterval:gap/1000.0];
            if(guard!=self->inputEpoch.load()||token!=self->version.load()||
               ![AndroidInput::focus(device) isEqual:focus]){
                asyncMain(^{reply(nil,@"手机已切换窗口或连接中断，已停止");});return;
            }
            __block BOOL safe=NO;
            dispatch_sync(dispatch_get_main_queue(),^{
                safe=guard==self->inputEpoch.load()&&token==self->version.load()&&
                    [self->armedKey isEqual:args[@"key"]]&&[self->lastFen isEqual:args[@"fen"]]&&
                    [self->lastBest isEqual:args[@"move"]]&&self->stream&&!self->paused&&self->engine.running&&
                    CGRectEqualToRect(rect,visibleBounds(self->mirrorID,self->mirrorPID))&&
                    self->mirrorPID==NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier&&
                    CACurrentMediaTime()-stamp<(i?3.5:2.6);
            });
            if(!safe||guard!=self->inputEpoch.load()||!AndroidInput::tap(device,i?pair.destination:pair.source)){
                asyncMain(^{reply(nil,@"安卓触控已取消，请核对选子状态");});return;
            }
        }
        asyncMain(^{reply(@YES,nil);});
    });
}
