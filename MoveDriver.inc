// 仅在开关开启期间注册独立的紧急停止热键。不监听普通按键。
-(void)cancelMove:(NSString*)reason {
    BOOL wasArmed=armedKey!=nil;
    moveHeld=NO;armedKey=nil;verifiedKey=nil;verifiedFrame=nil;postedFen=nil;
    [self forgetHand];inputBlocker=nil;verifiedBoard.reset();
    ++inputEpoch;
    phoneSerial=nil;phoneFocus=nil;inputRoute=nil;
    [self releasePanic];
    if(wasArmed && reason.length)[self emit:@"onMoveDisabled" value:reason];
}
// 授权属于当前窗口，走棋凭据只属于一局。结算、换边和等待轮次时保留热键与窗口授权，
// 立即撤销在途复核和未完成的第二次点击，防止上一局的着法落在新棋盘上。
-(void)holdMove {
    if(!armedKey)return;
    ++inputEpoch;
    moveHeld=YES;verifiedKey=nil;verifiedFrame=nil;[self forgetHand];
}
-(void)changeRound:(NSString*)op options:(NSDictionary*)a reply:(Reply)reply {
    if(!armedKey||![armedKey isEqual:a[@"key"]]||!stream||paused||!mirrorID||mirrorPID<=0){
        reply(nil,@"窗口授权已结束，请重新开启走棋");return;
    }
    if([op isEqual:@"holdMove"]){
        [self holdMove];reply(@YES,nil);return;
    }
    NSString *side=a[@"side"];
    if(![side isEqual:@"red"]&&![side isEqual:@"black"]){reply(nil,@"尚不能确定原窗口下方的颜色");return;}
    NSString *error=[self inputError:inputRoute];
    if(error){reply(nil,error);return;}
    if([a[@"focus"]boolValue]&&![self usesWindowEvents])[self focusSource];
    if(suspended||!latest||!engine.running||inputInFlight||CGRectIsEmpty(visibleBounds(mirrorID,mirrorPID))||
       [self inputUnavailable]){
        inputBlocker=@"window";
        reply(@{@"waiting":@YES,@"reason":[self inputUnavailable]?@"等待原窗口置前":@"等待原窗口恢复"},nil);return;
    }
    // 新局应允许重走相同开局。短暂停顿恢复时仍保留本局已发着法的去重记录。
    ++inputEpoch;
    const BOOL manualCheck=[a[@"recheckedFen"]isKindOfClass:NSString.class]&&
        [a[@"recheckedFen"]isEqual:postedFen]&&moveHeld;
    if([a[@"newGame"]boolValue]||manualCheck){postedFen=nil;[self forgetHand];}
    inputBlocker=nil;
    mySide=[side isEqual:@"red"]?@"w":@"b";
    // 原局面短暂失焦时保留已绑定的计时与结果，不把同一手重新从零开始算。
    if([a[@"newGame"]boolValue]||manualCheck||![searchArm isEqual:armedKey]||![searchRole isEqual:@"move"]){
        lastBest=nil;lastFen=nil;acceptingBest=NO;
    }
    verifiedKey=nil;verifiedFrame=nil;
    moveHeld=NO;
    reply(@{@"ready":@YES},nil);
}
-(void)panic:(NSNotification*)n { [self cancelMove:@"已紧急停止"]; [self stopNext:@"已紧急停止"]; }
-(void)interrupt:(NSNotification*)n { [self cancelMove:@"屏幕状态改变，自动走棋已关闭"]; [self stopNext:@"屏幕状态改变，续盘已停止"]; }
-(NSString*)ensureWindow:(CGRect)bounds taps:(ClickPair)pair {
    if(moveHeld || !armedKey || !stream || paused || suspended || !latest || !engine.running)return @"等待原窗口恢复";
    NSString *problem=[self inputError:inputRoute];if(problem)return problem;
    if(!CGRectEqualToRect(bounds,visibleBounds(mirrorID,mirrorPID)))
        return @"等待投屏窗口位置稳定";
    if([self usesWindowEvents])return nil;
    if([self inputUnavailable])return @"等待原投屏回到前台";
    if(!insideSelectedWindow(pair.source,mirrorID)||!insideSelectedWindow(pair.destination,mirrorID))
        return @"等待投屏棋盘无遮挡";
    if(NSEvent.pressedMouseButtons || (NSEvent.modifierFlags & (NSEventModifierFlagControl|NSEventModifierFlagCommand|NSEventModifierFlagOption|NSEventModifierFlagShift)))
        return @"等待鼠标和组合键松开";
    return nil;
}
-(void)arm:(NSDictionary*)a reply:(Reply)reply {
    [self cancelMove:nil];
    if(!stream||paused||!latest||!mirrorID||mirrorPID<=0||mirrorPID==getpid()||
       CGRectIsEmpty(visibleBounds(mirrorID,mirrorPID))){
        reply(nil,@"请选择一个可见的外部投屏窗口（需 macOS 15.2 或更新）");return;
    }
    NSString *route=a[@"method"]?:@"window";
    if(![@[@"window",@"mouse",@"ax",@"adb"] containsObject:route]){reply(nil,@"不支持的控制方式");return;}
    if([route isEqual:@"adb"]){[self bindPhone:a reply:reply];return;}
    NSString *problem=[self inputError:route];
    if(problem){reply(nil,problem);return;}
    [self finishArm:a reply:reply];
}
-(void)finishArm:(NSDictionary*)a reply:(Reply)reply {
    NSString *side=a[@"side"];
    if(![side isEqual:@"red"]&&![side isEqual:@"black"]){reply(nil,@"请先选我方颜色");return;}
    if(![self reservePanic]){reply(nil,@"紧急停止快捷键 ⌃⌥. 已被占用，请解除冲突");return;}
    inputRoute=a[@"method"]?:@"window";
    moveHeld=NO;armedKey=NSUUID.UUID.UUIDString;
    mySide=[side isEqual:@"red"]?@"w":@"b";
    // 仅在开启时让已选窗口所在应用获得一次焦点；之后不抢回用户切走的焦点。
    if(![self usesWindowEvents])[self focusSource];
    reply(armedKey,nil);
}
-(BOOL)boundToEngine:(NSDictionary*)a {
    if(![self validSearchForPlay:a] || moveHeld || !armedKey || ![a[@"key"] isEqual:armedKey] || !stream || paused || !latest || !engine.running ||
       ![lastBest isEqual:a[@"move"]] || ![lastFen isEqual:a[@"fen"]] || [lastFen isEqual:postedFen] ||
       (currentHand&&[currentHand->fen isEqual:lastFen]))return NO;
    NSArray *parts=[lastFen componentsSeparatedByString:@" "];
    return parts.count>=3 && [parts[1] isEqual:mySide];
}
-(void)recheck:(NSDictionary*)a reply:(Reply)reply {
    if(!armedKey||![a[@"key"]isEqual:armedKey]||!stream||paused){
        reply(nil,@"原窗口授权已结束");return;
    }
    if([postedFen isEqual:a[@"fen"]]||(currentHand&&[currentHand->fen isEqual:a[@"fen"]])){
        reply(@{@"sent":@YES},nil);return;
    }
    if(suspended||!latest||inputInFlight||[self inputUnavailable]){
        inputBlocker=@"window";
        reply(@{@"retry":@YES,@"waiting":@YES,@"block":@"window",@"reason":[self inputUnavailable]?@"等待原投屏回到前台":@"等待原窗口画面恢复"},nil);return;
    }
    if(engineSession&&[searchTask isEqual:a[@"task"]]&&CACurrentMediaTime()<earliestAction){
        reply(@{@"retry":@YES,@"waiting":@YES,@"reason":@"等待本手到达发送时刻"},nil);return;
    }
    if(![self boundToEngine:a]){
        reply(@{@"retry":@YES,@"rebind":@YES,@"reason":@"引擎着法已过期"},nil);return;
    }
    CGRect bounds=visibleBounds(mirrorID,mirrorPID);
    if(CGRectIsEmpty(bounds)){
        inputBlocker=@"window";
        reply(@{@"retry":@YES,@"waiting":@YES,@"block":@"window",@"reason":@"等待原窗口可见"},nil);return;
    }
    int token=version.load(),inputToken=inputEpoch.load();CGRect region=manual;NSInteger reader=skin;
    verifiedKey=nil;verifiedFrame=nil;verifiedBoard.reset();inputBlocker=nil;
    if([inputRoute isEqual:@"adb"]){[self checkPhone:a bounds:bounds reply:reply];return;}
    // 只使用本次请求发出后、同一共享窗口返回的完整帧。超时和取消均不能回退到预览。
    [self nextWindowFrame:^(CGImageRef img,double captured){
        if(inputToken!=self->inputEpoch.load()||token!=self->version.load() || ![self boundToEngine:a]){
            reply(@{@"retry":@YES,@"reason":@"正在等待棋盘稳定"},nil);return;
        }
        // 采集队列偶尔被静止刷新占用。此时没有产生点击凭据，可以等下一帧重新核对。
        if(!img){reply(@{@"retry":@YES,@"block":@"frame",@"reason":@"等待独立新画面"},nil);return;}
        CGImageRef retained=CGImageRetain(img);
        dispatch_async(self->inference,^{
            @autoreleasepool{
                NSDictionary *fresh=nil;
                try{
                    if(self->detector && token==self->version.load())fresh=scanFrame(*self->detector,retained,region,reader,true);
                }catch(const std::exception &e){NSLog(@"局面复核失败");}
                auto board=MoveEvidence::capture(retained,fresh);
                CGImageRelease(retained);
                asyncMain(^{
                    if(inputToken!=self->inputEpoch.load()||token!=self->version.load() || ![self boundToEngine:a]){
                        reply(@{@"retry":@YES,@"reason":@"正在等待棋盘稳定"},nil);return;
                    }
                    if(!CGRectEqualToRect(bounds,visibleBounds(self->mirrorID,self->mirrorPID))){
                        self->inputBlocker=@"window";
                        reply(@{@"retry":@YES,@"block":@"window",@"reason":@"等待投屏窗口位置稳定"},nil);return;
                    }
                    if(!fresh||fresh[@"error"]||CACurrentMediaTime()-captured>.82){
                        reply(@{@"retry":@YES,@"reason":fresh[@"error"]?:@"复核画面已过期，未点击"},nil);return;
                    }
                    self->verifiedKey=NSUUID.UUID.UUIDString;
                    self->verifiedFrame=fresh;self->verifiedBounds=bounds;self->verifiedTime=captured;self->verifiedBoard=board;
                    reply(@{@"ticket":self->verifiedKey,@"frame":fresh},nil);
                });
            }
        });
    }];
}
// 只读定位复用实际落子的取帧、整盘复核与坐标换算。此分支不激活游戏、发放点击凭据或投递事件。
-(void)previewMove:(NSDictionary*)a reply:(Reply)reply {
    if(armedKey||continueKey){reply(nil,@"请先关闭自动走棋和自动续盘");return;}
    if(!latest||!stream||suspended||paused||!mirrorID||mirrorPID<=0||[a[@"session"]unsignedIntegerValue]!=sourceSession){
        reply(nil,@"请先连接游戏窗口并恢复跟随");return;
    }
    NSString *move=lastBest,*fen=lastFen;
    if(![move isEqual:a[@"move"]]||![fen isEqual:a[@"fen"]]){
        reply(nil,@"请等待引擎完成这次分析");return;
    }
    const int epoch=version.load();
    CGRect region=manual;
    NSInteger reader=skin;
    [self nextWindowFrame:^(CGImageRef image,double timestamp){
        if(epoch!=self->version.load()||!self->stream||self->paused||!image){
            reply(nil,@"没有收到独立新帧，请等画面稳定后重试");return;
        }
        id snapshot=CFBridgingRelease(CGImageRetain(image));
        dispatch_async(self->inference,^{
            @autoreleasepool{
                CGImageRef img=(__bridge CGImageRef)snapshot;
                NSDictionary *fresh=nil;
                try{
                    if(self->detector&&epoch==self->version.load())
                        fresh=scanFrame(*self->detector,img,region,reader,true);
                }catch(const std::exception &e){fresh=nil;}
                if(!fresh||fresh[@"error"]){
                    asyncMain(^{reply(nil,fresh[@"error"]?:@"无法复核当前棋盘");});return;
                }
                const double w=CGImageGetWidth(img),h=CGImageGetHeight(img);
                const CGRect full=CGRectMake(0,0,w,h);
                ClickPair pair{};
                if(!chessCoordinates(fresh,a[@"grid"],move,[a[@"flipped"]boolValue],full,pair)){
                    asyncMain(^{reply(nil,@"交点位置不一致，请恢复窗口比例后重试");});return;
                }
                NSArray *grid=fresh[@"grid"],*offset=fresh[@"source"];
                CGRect board=CGRectMake([offset[0]doubleValue]+[grid[0]doubleValue],
                    [offset[1]doubleValue]+[grid[1]doubleValue],[grid[2]doubleValue],[grid[3]doubleValue]);
                CGRect area=CGRectIntersection(full,CGRectIntegral(CGRectInset(board,-board.size.width*.078,-board.size.height*.07)));
                CGImageRef crop=CGImageCreateWithImageInRect(img,area);
                if(!crop){asyncMain(^{reply(nil,@"无法提取局部棋盘");});return;}
                NSString *url=dataURL(crop);
                CGImageRelease(crop);
                auto relative=^NSArray *(CGPoint p){return @[@((p.x-area.origin.x)/area.size.width),@((p.y-area.origin.y)/area.size.height)];};
                NSArray *marks=@[relative(pair.source),relative(pair.destination)];
                asyncMain(^{
                    if(epoch!=self->version.load()||self->armedKey||self->continueKey||![self->lastBest isEqual:move]||
                       ![self->lastFen isEqual:fen]||!self->stream||self->paused){
                        reply(nil,@"连线或引擎着法已变化，请重新定位");return;
                    }
                    CGRect rect=visibleBounds(self->mirrorID,self->mirrorPID);
                    ClickPair desktop{};
                    BOOL mapped=chessCoordinates(fresh,a[@"grid"],move,[a[@"flipped"]boolValue],rect,desktop);
                    BOOL visible=mapped&&insideSelectedWindow(desktop.source,self->mirrorID)&&insideSelectedWindow(desktop.destination,self->mirrorID);
                    reply(@{@"image":url,@"marks":marks,@"frame":fresh,@"mapped":@(mapped),@"visible":@(visible),
                            @"age":@(lround(1000*(CACurrentMediaTime()-timestamp))),@"access":accessState()},nil);
                });
            }
        });
    }];
}

-(void)play:(NSDictionary*)a reply:(Reply)complete {
    // 一次走棋覆盖选子、落子和最后一次抬起。同一时间不允许续盘向窗口插入第三个点。
    if(inputInFlight){complete(@{@"defer":@"仍在完成上一手"},nil);return;}
    if(continueKey&&(continueBusy||(matchAt&&CACurrentMediaTime()-matchAt<2.5))){
        complete(@{@"defer":@"正在复核结算按钮"},nil);return;
    }
    NSString *request=NSUUID.UUID.UUIDString;
    inputInFlight=request;
    Reply reply=^(id value,NSString *error){
        if([request isEqual:self->inputInFlight]){
            self->inputInFlight=nil;self->releasedAfter=CACurrentMediaTime()+.09;
        }
        complete(value,error);
    };
    if(!armedKey||![a[@"key"]isEqual:armedKey]||!stream||paused){reply(nil,@"原窗口授权已结束");return;}
    if(![self boundToEngine:a] || ![verifiedKey isEqual:a[@"ticket"]] ||
       CACurrentMediaTime()-verifiedTime>([inputRoute isEqual:@"adb"]?2.4:.90)){reply(@{@"defer":@"复核凭据已过期"},nil);return;}
    CGRect rect=verifiedBounds;BOOL adb=[inputRoute isEqual:@"adb"];
    ClickPair pair={};
    if(!chessCoordinates(verifiedFrame,a[@"grid"],lastBest,[a[@"flipped"] boolValue],adb?phoneScreen:rect,pair)){
        reply(@{@"defer":@"等待棋盘坐标稳定"},nil);return;
    }
    if(adb){
        verifiedKey=nil;verifiedFrame=nil;postedFen=lastFen;
        [self sendPhone:pair window:rect move:a reply:reply];return;
    }
    NSString *problem=[self inputError:inputRoute];
    if(problem){reply(nil,problem);return;}
    NSString *err=[self ensureWindow:rect taps:pair];
    if(err){
        inputBlocker=CGRectEqualToRect(rect,visibleBounds(mirrorID,mirrorPID))?@"points":@"window";
        blockedPoints=pair;
        reply(@{@"defer":err,@"block":@"window"},nil);return;
    }
    // 一次性凭据防止同一着法在 WebView 刷新或引擎重复输出时重发。
    NSDictionary *startingFrame=verifiedFrame;
    verifiedKey=nil;verifiedFrame=nil;
    NSString *key=armedKey;
    int epoch=version.load(),inputToken=inputEpoch.load();
    BOOL ax=[inputRoute isEqual:@"ax"];
    CGFloat maximum=MIN(rect.size.width,rect.size.height)*.19;
    if(ax&&!canPressSquares(pair,mirrorPID,maximum)){
        reply(nil,@"该游戏没有可按下的独立棋格，请选窗口定向方式");return;
    }
    if(![self sendBoardPoint:pair.source bounds:rect]){
        reply(@{@"defer":@"未能发送选子点击"},nil);return;
    }
    // 起点发出不等于整手完成。起点由独立凭据锁定，只有终点确实发出后才登记整手防重。
    QMMoveHand *hand=[QMMoveHand new];
    hand->token=NSUUID.UUID.UUIDString;
    hand->fen=lastFen;hand->move=lastBest;hand->task=searchTask;
    hand->flipped=[a[@"flipped"]boolValue];hand->session=sourceSession;
    hand->frame=startingFrame;
    hand->baseline=verifiedBoard;verifiedBoard.reset();
    hand->started=CACurrentMediaTime();hand->sourceOnly=YES;hand->bounds=rect;
    currentHand=hand;
    void (^partial)(NSString*)=^(NSString *reason){
        reply(@{@"partial":reason,@"hand":hand->token,@"phase":@"source"},nil);
    };
    NSInteger gap=MAX(140,MIN(550,[a[@"gap"] integerValue]));
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,gap*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        if(self->currentHand!=hand||CACurrentMediaTime()-hand->started>gap/1000.+.45||
           inputToken!=self->inputEpoch.load()||epoch!=self->version.load()||![self->armedKey isEqual:key] || ![self->lastBest isEqual:a[@"move"]] ||
           ![self->lastFen isEqual:a[@"fen"]]){
            partial(@"选子后画面变化，核对是否仍选中原棋子");return;
        }
        NSString *error=[self ensureWindow:rect taps:pair];
        if(error){
            NSString *lost=[self inputError:self->inputRoute];
            if(lost)reply(nil,lost);
            else {self->inputBlocker=@"window";partial(error);}
            return;
        }
        if(hand->baseline&&self->lastCapture>hand->started){
            auto now=MoveEvidence::capture(self->latest,hand->frame);
            int first=MoveEvidence::squareIndex(hand->move,hand->flipped);
            int last=MoveEvidence::squareIndex(hand->move,hand->flipped,2);
            if(MoveEvidence::changedUnderMove(hand->baseline,now,first,last)){
                partial(@"选子后棋盘变化，等待清晰画面");return;
            }
        }
        if(![self sendBoardPoint:pair.destination bounds:rect]){partial(@"起点已发送，正在核对落点");return;}
        hand->sourceOnly=NO;hand->consumed=YES;self->postedFen=hand->fen;hand->baseline.reset();hand->frame=nil;
        reply(@{@"phase":@"pair",@"hand":hand->token},nil);
    });
}
