-(void)stopNext:(NSString*)reason {
    ++seriesEpoch;seriesDevice=nil;seriesFocus=nil;seriesRoute=nil;
    BOOL active=continueKey!=nil;
    completedButtons=nil;continueKey=nil;continueSteps=nil;continueBusy=NO;
    lastProbeSequence=matchSequence=0;
    continueIndex=0;matchAt=0;nextCheck=0;awaitingGame=NO;activatedAt=0;
    if(active&&reason.length)[self emit:@"onSeriesOff" value:reason];
    [self releasePanic];
}
-(void)sendSeriesToPhone:(NSDictionary*)button location:(ContinueControl::Hit)hit
                   window:(CGRect)rect point:(CGPoint)point complete:(void(^)(BOOL))complete {
    NSString *serial=seriesDevice,*focus=seriesFocus;
    const int token=seriesEpoch.load();
    const double started=CACurrentMediaTime();
    dispatch_async(inputQueue,^{
        @autoreleasepool{
            CGImageRef screen=token==self->seriesEpoch.load()?AndroidInput::copyScreenshot(serial,focus):nullptr;
            auto found=ContinueControl::locatePhone(button,screen,hit);
            CGPoint target=CGPointZero;
            if(screen){
                target=CGPointMake(found.x*CGImageGetWidth(screen),found.y*CGImageGetHeight(screen));
                CGImageRelease(screen);
            }
            __block BOOL ok=NO;
            if(found.found&&token==self->seriesEpoch.load()&&[AndroidInput::focus(serial) isEqual:focus]){
                dispatch_sync(dispatch_get_main_queue(),^{
                    ok=token==self->seriesEpoch.load()&&self->continueKey&&self->stream&&!self->paused&&!self->suspended&&
                        self->mirrorPID==NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier&&
                        CGRectEqualToRect(rect,visibleBounds(self->mirrorID,self->mirrorPID))&&insideSelectedWindow(point,self->mirrorID)&&
                        !NSEvent.pressedMouseButtons&&!(NSEvent.modifierFlags&(NSEventModifierFlagControl|NSEventModifierFlagCommand|NSEventModifierFlagOption|NSEventModifierFlagShift))&&
                        CACurrentMediaTime()-started<2.4&&ContinueControl::stillMatches(button,self->latest,hit);
                });
            }
            BOOL sent=ok&&token==self->seriesEpoch.load()&&AndroidInput::tap(serial,target);
            asyncMain(^{complete(sent);});
        }
    });
}
-(void)nextCommand:(NSString*)op options:(NSDictionary*)a reply:(Reply)reply {
    if([op isEqual:@"seriesStop"]){
        [self stopNext:nil];reply(@YES,nil);return;
    }
    if([op isEqual:@"seriesForget"]){
        referenceImage=nil;referenceKey=nil;reply(@YES,nil);return;
    }
    // 同一共享流短暂缺帧时保留开关，绝不拿旧缩略图补点。
    if([op isEqual:@"seriesCheck"]&&stream&&[continueKey isEqual:a[@"key"]]&&
       [a[@"session"]unsignedIntegerValue]==sourceSession&&(!latest||suspended)){
        matchAt=0;reply(@{@"state":@"suspended"},nil);return;
    }
    // 确认换局只轮换凭据，不取图也不点击；画面刚好暂停时可以安全完成这一步。
    if(!stream||((!latest||suspended)&&![op isEqual:@"seriesNext"])||!mirrorID||mirrorPID<=0||
       [a[@"session"] unsignedIntegerValue]!=sourceSession){
        reply(nil,@"请先恢复并选择当前游戏窗口");return;
    }
    if([op isEqual:@"seriesShot"]){
        referenceImage=CFBridgingRelease(CGImageRetain(latest));
        referenceKey=NSUUID.UUID.UUIDString;
        reply(@{@"image":dataURL(latest),@"key":referenceKey},nil);return;
    }
    if([op isEqual:@"seriesMark"]){
        if(!referenceImage||![referenceKey isEqual:a[@"key"]]){reply(nil,@"参考画面已变化，请重新截图");return;}
        double x=[a[@"x"] doubleValue],y=[a[@"y"] doubleValue];
        CGImageRef src=(__bridge CGImageRef)referenceImage,thumb=nullptr;
        ContinueControl::Patch patch{};
        double w=[a[@"w"]doubleValue],h=[a[@"h"]doubleValue];
        if(!(w>.01&&w<.90&&h>.005&&h<.8)){
            w=.27*MIN(CGImageGetWidth(src),CGImageGetHeight(src))/CGImageGetWidth(src);
            h=.27*MIN(CGImageGetWidth(src),CGImageGetHeight(src))/CGImageGetHeight(src)*ContinueControl::H/ContinueControl::W;
        }
        if(!ContinueControl::sample(src,x,y,patch,&thumb,w,h)){reply(nil,@"请点在窗口内的按钮文字中心");return;}
        if(!ContinueControl::identifiable(patch.data())){
            CGImageRelease(thumb);
            reply(nil,@"此处特征太少，请点击按钮文字或图标中心");return;
        }
        NSData *data=[NSData dataWithBytes:patch.data() length:patch.size()];
        NSString *url=dataURL(thumb);
        CGImageRelease(thumb);
        reply(@{@"x":@(x),@"y":@(y),@"w":@(w),@"h":@(h),@"aspect":@(CGImageGetWidth(src)/double(CGImageGetHeight(src))),
            @"thumb":url,@"patch":[data base64EncodedStringWithOptions:0]},nil);return;
    }
    if([op isEqual:@"seriesPreview"]){
        NSArray *steps=a[@"steps"];
        if(![steps isKindOfClass:NSArray.class]||steps.count>6||![referenceKey isEqual:a[@"key"]]||!referenceImage){
            reply(nil,@"请重新获取画面");return;
        }
        id saved=referenceImage;
        dispatch_async(inputQueue,^{
            @autoreleasepool{
                NSMutableArray *matches=[NSMutableArray array];
                for(NSDictionary *step in steps){
                    auto pt=ContinueControl::locate(step,(__bridge CGImageRef)saved);
                    [matches addObject:@{@"found":@(pt.found),@"x":@(pt.x),@"y":@(pt.y)}];
                }
                asyncMain(^{reply(matches,nil);});
            }
        });
        return;
    }
    if([op isEqual:@"seriesArm"]){
        [self stopNext:nil];
        if(paused){reply(nil,@"跟随已暂停");return;}
        if(mirrorPID==getpid()||CGRectIsEmpty(visibleBounds(mirrorID,mirrorPID))){
            reply(nil,@"请选择可见的外部游戏窗口");return;
        }
        NSArray *steps=a[@"steps"];
        if(![steps isKindOfClass:NSArray.class]||steps.count<1||steps.count>6||
           ![a[@"limit"]isKindOfClass:NSNumber.class]||![a[@"delay"]isKindOfClass:NSNumber.class]||![a[@"any"]isKindOfClass:NSNumber.class]){
            reply(nil,@"请先截图设定 1 到 6 个步骤");return;
        }
        for(NSDictionary *step in steps)if(!ContinueControl::feature(step)){
            reply(nil,@"方案中的按钮无法辨认，请重新设置");return;
        }
        BOOL phone=[a[@"method"]isEqual:@"adb"];
        NSString *device=a[@"serial"];
        if(phone&&(!AndroidInput::validID(device)||![permittedDevices containsObject:device])){
            reply(nil,@"请先检测并选择已授权的安卓设备");return;
        }
        NSString *route=a[@"method"]?:@"window";
        if(![@[@"adb",@"window",@"mouse"]containsObject:route]){reply(nil,@"请选择续盘方式");return;}
        NSString *error=[self inputError:route];
        if(error){reply(nil,error);return;}
        if(![self reservePanic]){reply(nil,@"紧急停止键被占用");return;}
        seriesRoute=route;
        completedButtons=[NSMutableIndexSet indexSet];anyOrder=[a[@"any"] boolValue];
        continueSteps=[steps copy];continueKey=NSUUID.UUID.UUIDString;
        continueIndex=0;continuedCount=0;continueLimit=MAX(0,MIN(50,[a[@"limit"] integerValue]));
        continueDelay=MAX(.35,MIN(3.,[a[@"delay"] doubleValue]/1000.));
        if(phone){
            const int token=seriesEpoch.load();
            dispatch_async(inputQueue,^{
                @autoreleasepool{
                    NSString *focus=AndroidInput::focus(device);
                    asyncMain(^{
                        if(token!=self->seriesEpoch.load()){reply(nil,@"续盘已取消");return;}
                        if(!focus||!self->stream||self->paused||self->suspended){
                            [self stopNext:nil];reply(nil,@"无法确认安卓前台游戏窗口，续盘未开启");return;
                        }
                        self->seriesDevice=device;self->seriesFocus=focus;
                        [self focusSource];
                        reply(self->continueKey,nil);
                    });
                }
            });
            return;
        }
        if([seriesRoute isEqual:@"mouse"])[self focusSource];
        reply(continueKey,nil);return;
    }
    if(!continueKey||![continueKey isEqual:a[@"key"]]||paused){reply(nil,@"续盘已关闭");return;}
    if([op isEqual:@"seriesNext"]){
        // 不依据延时开始新一轮。只有识别器确认新的棋局后才允许再次匹配第一步。
        if(continueIndex||awaitingGame)continuedCount++;
        if(continueLimit&&continuedCount>=continueLimit){[self stopNext:nil];reply(@NO,nil);return;}
        ++seriesEpoch;[completedButtons removeAllIndexes];
        lastProbeSequence=matchSequence=0;
        continueIndex=0;matchAt=0;nextCheck=CACurrentMediaTime()+1.2;activatedAt=0;awaitingGame=NO;
        continueKey=NSUUID.UUID.UUIDString;
        continueBusy=NO;
        reply(continueKey,nil);return;
    }
    if(![op isEqual:@"seriesCheck"]){reply(nil,@"未知续盘操作");return;}
    double now=CACurrentMediaTime();
    if(awaitingGame||continueIndex>=continueSteps.count){
        // 匹配或换场时间可能很长。保留启用状态，但只有首次确认新棋局才能重置本轮的去重标记。
        reply(@{@"state":@"done"},nil);return;
    }
    if(!seriesDevice&&!CGPreflightPostEventAccess()){
        [self stopNext:@"事件投递权限已失效，请查看「权限检测」"];reply(nil,@"事件投递权限已失效");return;
    }
    if(!activatedAt)activatedAt=now;
    if(continueIndex&&now-activatedAt>30){
        awaitingGame=YES;matchAt=0;
        reply(@{@"state":@"done"},nil);return;
    }
    if(continueBusy||waitingFrame||inputInFlight||now<releasedAfter||now<nextCheck){
        reply(@{@"state":@"idle"},nil);return;
    }
    const bool directed=[seriesRoute isEqual:@"window"];
    if(!directed&&NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier!=mirrorPID){
        matchAt=0;lastProbeSequence=0;reply(@{@"state":@"front"},nil);return;
    }
    CGRect rect=visibleBounds(mirrorID,mirrorPID);

    if(CGRectIsEmpty(rect)){
        matchAt=0;lastProbeSequence=0;reply(@{@"state":@"suspended"},nil);return;
    }
    const int epoch=version.load();
    NSString *key=continueKey;
    // 第一遍只用共享流已有图像找候选，避免每隔半秒强制刷新静止棋盘、挤占落子复核。
    // 只有命中才去等独立新帧。相同采集序号的图像不可能给自己投第二票。
    const BOOL checking=matchAt>0&&now-matchAt<2.5;
    if(!checking&&lastProbeSequence==captureSequence&&lastProbeSequence){
        matchAt=0;reply(@{@"state":@"waiting"},nil);return;
    }
    continueBusy=YES;
    WindowFrameReply inspect=^(CGImageRef frame,double stamp){
        if(![self->continueKey isEqual:key]){reply(nil,@"连线状态变化，已取消");return;}
        if(epoch!=self->version.load()||self->paused||!frame||CACurrentMediaTime()-stamp>.85){
            self->continueBusy=NO;self->matchAt=0;self->lastProbeSequence=0;reply(@{@"state":@"waiting"},nil);return;
        }
        const NSUInteger frameNumber=self->captureSequence;
        // 图像搜索在串行队列完成，主线程只保留最终权限和窗口校验，保证紧急停止不排在模板匹配后。
        NSArray *steps=self->continueSteps;
        NSIndexSet *used=[self->completedButtons copy];
        BOOL any=self->anyOrder;
        NSUInteger index=self->continueIndex,previous=self->lastSeriesIndex;
        auto last=ContinueControl::Hit{self->lastSeriesClick.x,self->lastSeriesClick.y,true};
        double ratio=CGImageGetHeight(frame)/double(CGImageGetWidth(frame));
        id snapshot=CFBridgingRelease(CGImageRetain(frame));
        dispatch_async(self->inputQueue,^{
            @autoreleasepool{
                ContinueControl::Hit hit;
                NSUInteger matched=0;
                for(NSUInteger i=0;i<steps.count;i++){
                    if([used containsIndex:i])continue;
                    if(!any&&i!=index)continue;
                    hit=ContinueControl::locate(steps[i],(__bridge CGImageRef)snapshot);
                    if(hit.found){
                        // 同一位置录入两个相似目标时，旧按钮未消失前绝不在原位补点。
                        if(index&&previous<steps.count&&fabs(hit.x-last.x)<.02&&fabs(hit.y-last.y)<.02&&
                           ContinueControl::stillMatches(steps[previous],(__bridge CGImageRef)snapshot,last)){
                            hit={};continue;
                        }
                        matched=i;break;
                    }
                }
                asyncMain(^{
                    if(![self->continueKey isEqual:key]){reply(nil,@"续盘已取消");return;}
                    self->continueBusy=NO;
                    if(epoch!=self->version.load()||self->paused||!self->latest||CACurrentMediaTime()-stamp>.9){
                        self->matchAt=0;reply(@{@"state":@"waiting"},nil);return;
                    }
                    self->lastProbeSequence=frameNumber;
                    if(!hit.found){self->matchAt=0;reply(@{@"state":@"waiting"},nil);return;}
                    double time=CACurrentMediaTime();
                    if(self->inputInFlight||time<self->releasedAfter){
                        self->matchAt=0;self->lastProbeSequence=0;
                        reply(@{@"state":@"waiting"},nil);return;
                    }
                    if(!checking||frameNumber==self->matchSequence||!self->matchAt||time-self->matchAt>2.5||matched!=self->matchIndex||
                       fabs(hit.x-self->matchedPoint.x)>.012||fabs(hit.y-self->matchedPoint.y)>.012){
                        self->matchIndex=matched;self->matchedPoint=CGPointMake(hit.x,hit.y);
                        self->matchSequence=frameNumber;
                        self->matchAt=time;reply(@{@"state":@"confirming",@"button":@(matched+1)},nil);return;
                    }
                    if(time-self->matchAt<.32){reply(@{@"state":@"confirming",@"button":@(matched+1)},nil);return;}
                    CGPoint pt=CGPointMake(rect.origin.x+rect.size.width*hit.x,rect.origin.y+rect.size.height*hit.y);
                    BOOL ok=CACurrentMediaTime()-stamp<.90&&(self->seriesDevice||CGPreflightPostEventAccess())&&self->stream&&!self->suspended&&
                        !CGRectIsEmpty(rect)&&CGRectEqualToRect(rect,visibleBounds(self->mirrorID,self->mirrorPID))&&
                        fabs(rect.size.width*ratio/rect.size.height-1)<.02&&
                        (directed||(self->mirrorPID==NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier&&
                        insideSelectedWindow(pt,self->mirrorID)&& !NSEvent.pressedMouseButtons&&
                        !(NSEvent.modifierFlags&(NSEventModifierFlagControl|NSEventModifierFlagCommand|NSEventModifierFlagOption|NSEventModifierFlagShift))));
                    if(!ok){self->matchAt=0;self->lastProbeSequence=0;reply(@{@"state":directed?@"suspended":@"front"},nil);return;}
                    // 在图像处理期间若用户已跳转至别的画面，再在最新帧上原位核对一次，不能使用旧坐标。
                    NSDictionary *button=self->continueSteps[matched];
                    if(self->latest!=(__bridge CGImageRef)snapshot&&!ContinueControl::stillMatches(button,self->latest,hit)){
                        self->matchAt=0;reply(@{@"state":@"waiting"},nil);return;
                    }
                    self->matchAt=0;
                    self->continueBusy=YES;
                    void (^doneClick)(BOOL)=^(BOOL sent){
                        if(![self->continueKey isEqual:key]){reply(nil,@"续盘已取消");return;}
                        self->continueBusy=NO;
                        if(!sent){
                            // 鼠标方式返回失败表示事件未创建，仍须重新匹配两帧。手机触控结果不明时不重发。
                            if(!self->seriesDevice){
                                self->lastProbeSequence=0;self->nextCheck=CACurrentMediaTime()+.6;
                                reply(@{@"state":@"confirming",@"button":@(matched+1)},nil);return;
                            }
                            NSString *error=@"手机按钮或前台窗口未通过复核，已停止续盘";
                            [self cancelMove:@"续盘点击失败，请核对窗口后重新开启走棋"];
                            [self stopNext:error];reply(nil,error);return;
                        }
                        [self holdMove];
                        self->activatedAt=CACurrentMediaTime();
                        self->nextCheck=self->activatedAt+self->continueDelay;
                        self->lastSeriesClick=CGPointMake(hit.x,hit.y);self->lastSeriesIndex=matched;
                        [self->completedButtons addIndex:matched];
                        NSUInteger completed=++self->continueIndex;
                        BOOL done=completed>=self->continueSteps.count;
                        self->awaitingGame=done;
                        BOOL final=done&&self->continueLimit&&self->continuedCount+1>=self->continueLimit;
                        // 等待换场期间保留两个开关的紧急停止键。
                        reply(@{@"state":@"clicked",@"count":@(completed),@"button":@(matched+1),@"done":@(done),@"final":@(final)},nil);
                    };
                    if(self->seriesDevice)[self sendSeriesToPhone:button location:hit window:rect point:pt complete:doneClick];
                    else doneClick(directed?postWindowClick(pt,self->mirrorID,self->mirrorPID,rect):postClick(pt));
                });
            }
        });
    };
    if(checking){
        // 若自然送帧已提供间隔足够的第二张图，立即复核，静止时才请求后续帧。
        if(captureSequence!=matchSequence&&lastCapture-matchAt>=.32&&now-lastCapture<.7)inspect(latest,lastCapture);
        else [self nextWindowFrame:inspect];
    }else inspect(latest,now);
}
