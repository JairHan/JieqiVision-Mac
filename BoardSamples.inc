// 只在用户选中的实时窗口内取样。帧号将模型输出和同一张棋盘图绑定，避免异步回调串帧。
-(NSURL *)samplesDirectory {
    NSURL *base=[NSFileManager.defaultManager URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
    // 继续读取旧版的采样与归档目录，避免拆分已有样本及容量统计。
    return [base URLByAppendingPathComponent:@"JieqiBox/识别样本" isDirectory:YES];
}
-(void)startSamples {
    sampleQueue=dispatch_queue_create("local.jieqi.samples",DISPATCH_QUEUE_SERIAL);
    sampleFrames=[NSMutableArray array];
    recentSamples=[NSMutableArray array];
    [NSUserDefaults.standardUserDefaults registerDefaults:@{@"CollectBoardSamples":@YES}];
    collecting=[NSUserDefaults.standardUserDefaults boolForKey:@"CollectBoardSamples"];
    [self countSamples];
}
-(void)countSamples {
    NSURL *dir=[self samplesDirectory];
    auto cur=SampleStore::measure(dir,NO);
    auto arc=SampleStore::measure(SampleStore::archive(dir),YES);
    sampleCount=cur.count;sampleBytes=cur.bytes;archiveCount=arc.count;archiveBytes=arc.bytes;
    autoFull=sampleBytes+archiveBytes>=SampleStore::autoLimit;
    manualFull=sampleBytes+archiveBytes>=SampleStore::totalLimit;
}
-(NSDictionary *)sampleStatus {
    return @{@"enabled":@(collecting),@"count":@(sampleCount),@"archived":@(archiveCount),
             @"full":@(autoFull),@"manualFull":@(manualFull),@"used":@((sampleBytes+archiveBytes)/SampleStore::MiB),
             @"status":sampleNotice.length?sampleNotice:(autoFull?@"请移出旧归档，再重新开启采样":@"")};
}
-(void)resetSamples {
    [sampleFrames removeAllObjects];
    [recentSamples removeAllObjects];
    lastSampleTime=0;lastFailureTime=0;
    ++sampleEpoch;
}
-(NSDictionary *)registerSample:(NSDictionary*)frame image:(CGImageRef)image {
    if(!stream || paused || !frame[@"grid"] || !frame[@"source"])return frame;
    NSArray *sourceRect=frame[@"source"],*g=frame[@"grid"];
    double dx=[g[2] doubleValue]/8,dy=[g[3] doubleValue]/9;
    if(dx<12||dy<12||dx/dy<.72||dx/dy>1.34)return frame;
    // 对弹窗、聊天界面、菜单等没有足够棋子的画面不存档。
    NSInteger pieces=0,kings=0,backs=0;
    for(NSArray *b in frame[@"boxes"]){
        int k=[b[0] intValue];
        double x=([b[2] doubleValue]-[g[0] doubleValue])/dx,y=([b[3] doubleValue]-[g[1] doubleValue])/dy;
        if([b[1] doubleValue]<.32||x<-.4||x>8.4||y<-.4||y>9.4||fabs(x-round(x))>.38||fabs(y-round(y))>.38)continue;
        if([b[4] doubleValue]/dx<.52||[b[4] doubleValue]/dx>1.36)continue;
        if(k==9||k==31)++kings;
        if(k>=12&&k<=26)++backs;
        ++pieces;
    }
    if(pieces<2 || !(kings>=2 || (pieces>=5&&kings>=1) || (pieces>=9&&backs>=5)))return frame;
    double ox=[sourceRect[0] doubleValue],oy=[sourceRect[1] doubleValue];
    CGRect bounds=CGRectMake(ox+[g[0] doubleValue]-.58*dx,oy+[g[1] doubleValue]-.58*dy,9.16*dx,10.16*dy);
    CGRect clipped=CGRectIntersection(CGRectIntegral(bounds),CGRectMake(0,0,CGImageGetWidth(image),CGImageGetHeight(image)));
    if(CGRectIsEmpty(clipped))return frame;
    CGImageRef crop=CGImageCreateWithImageInRect(image,clipped);
    if(!crop)return frame;
    NSNumber *num=@(++sampleIndex);
    NSDictionary *row=@{@"id":num,@"image":CFBridgingRelease(crop),@"frame":frame,
      @"offset":@[@(clipped.origin.x-ox),@(clipped.origin.y-oy)],@"date":[NSDate date]};
    [sampleFrames addObject:row];
    while(sampleFrames.count>3)[sampleFrames removeObjectAtIndex:0];
    NSMutableDictionary *out=[frame mutableCopy];out[@"sampleID"]=num;return out;
}
-(BOOL)writeSample:(NSDictionary*)args manual:(BOOL)flag {
    if(!stream || (!flag&&(!collecting||paused)))return NO;
    NSDictionary *row=nil;
    for(NSDictionary *r in sampleFrames)if([r[@"id"] isEqual:args[@"id"]])row=r;
    if(!row || sampleWriting){
        if(flag){sampleNotice=sampleWriting?@"正在保存上一张":@"暂无可保存的棋盘";[self emit:@"onSampleStatus" value:[self sampleStatus]];}
        return NO;
    }
    if(flag?manualFull:autoFull)return NO;
    NSString *reason=flag?@"手动标错":args[@"reason"];
    if(![reason isKindOfClass:NSString.class])return NO;
    NSString *signature=[NSString stringWithFormat:@"%@/%@",reason,args[@"signature"]?:@""];
    CFTimeInterval now=CACurrentMediaTime();
    // 普通局面仅存一次，相同异常不反复落盘。用户主动标错不受自动去重限制。
    if(!flag && [recentSamples containsObject:signature])return YES;
    if(!flag && now-lastSampleTime<.35)return NO;
    BOOL isFailure=[reason isEqual:@"识别失败"]||[reason isEqual:@"动画或遮挡"];
    // 连续特效帧最多五秒一张，不挤占正常落子或用户标注的写入机会。
    if(isFailure && now-lastFailureTime<5)return NO;
    if(isFailure)lastFailureTime=now;
    lastSampleTime=now;sampleWriting=YES;
    NSUInteger epoch=sampleEpoch;
    NSURL *dir=[self samplesDirectory];
    SampleStore::Usage cur{sampleBytes,sampleCount},arc{archiveBytes,archiveCount};
    dispatch_async(sampleQueue,^{
        @autoreleasepool {
            NSDateFormatter *fmt=[NSDateFormatter new];fmt.locale=[NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
            fmt.dateFormat=@"yyyyMMdd-HHmmss-SSS";
            NSString *stem=[NSString stringWithFormat:@"%@-%@",[fmt stringFromDate:row[@"date"]],[NSUUID.UUID.UUIDString substringToIndex:12]];
            NSURL *png=[dir URLByAppendingPathComponent:[stem stringByAppendingString:@".png"]];
            NSURL *meta=[dir URLByAppendingPathComponent:[stem stringByAppendingString:@".json"]];
            CGImageRef crop=(__bridge CGImageRef)row[@"image"];
            NSBitmapImageRep *bitmap=[[NSBitmapImageRep alloc]initWithCGImage:crop];
            NSData *img=[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
            NSDictionary *entry=@{@"schema":@1,@"image":png.lastPathComponent,@"reason":reason,
                @"time":@([row[@"date"] timeIntervalSince1970]),@"prediction":args[@"board"]?:@"",
                @"previous":args[@"previous"]?:@"",@"details":args[@"details"]?:@[],@"cropOffset":row[@"offset"],
                @"recognition":row[@"frame"],@"version":NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"]};
            NSData *info=[NSJSONSerialization dataWithJSONObject:entry options:0 error:nil];
            NSUInteger length=img.length+info.length;
            // 在串行后台队列内按真实编码长度判断，先归档再保存触发轮换的这一帧。
            auto active=cur,archived=arc;
            NSInteger moved=0;
            const uint64_t limit=flag?SampleStore::totalLimit:SampleStore::autoLimit;
            if(active.count>=SampleStore::batchCount || active.bytes+length>SampleStore::batchLimit ||
               active.bytes+archived.bytes+length>limit){
                active=SampleStore::measure(dir,NO);
                archived=SampleStore::measure(SampleStore::archive(dir),YES);
                if(active.bytes+archived.bytes+length<=limit && (active.count>=SampleStore::batchCount || active.bytes+length>SampleStore::batchLimit)){
                    moved=SampleStore::roll(dir);
                    active=SampleStore::measure(dir,NO);
                    archived=SampleStore::measure(SampleStore::archive(dir),YES);
                }
            }
            BOOL cap=active.bytes+archived.bytes+length>limit;
            NSNumber *free=nil;
            [dir.URLByDeletingLastPathComponent getResourceValue:&free forKey:NSURLVolumeAvailableCapacityKey error:nil];
            BOOL lowSpace=free && free.unsignedLongLongValue<2ULL*1024*SampleStore::MiB+length;
            BOOL ok=img.length && info.length && !cap && !lowSpace && moved>=0 &&
                [NSFileManager.defaultManager createDirectoryAtURL:dir withIntermediateDirectories:YES attributes:@{NSFilePosixPermissions:@0700} error:nil] &&
                [img writeToURL:png options:NSDataWritingAtomic error:nil];
            if(ok && ![info writeToURL:meta options:NSDataWritingAtomic error:nil]){
                [NSFileManager.defaultManager removeItemAtURL:png error:nil];ok=NO;
            }
            asyncMain(^{
                self->sampleWriting=NO;
                self->sampleBytes=active.bytes;self->sampleCount=active.count;
                self->archiveBytes=archived.bytes;self->archiveCount=archived.count;
                self->autoFull=lowSpace||cap||active.bytes+archived.bytes+(ok?length:0)>=SampleStore::autoLimit;
                self->manualFull=lowSpace||(cap&&flag)||active.bytes+archived.bytes+(ok?length:0)>=SampleStore::totalLimit;
                if(ok){
                    self->sampleBytes+=length;++self->sampleCount;
                    if(epoch==self->sampleEpoch){
                        [self->recentSamples addObject:signature];
                        if(self->recentSamples.count>300)[self->recentSamples removeObjectAtIndex:0];
                    }
                    self->sampleNotice=flag?@"已标记错例":moved>0?@"本批样本已归档，继续采样":@"";
                }else self->sampleNotice=lowSpace?@"磁盘可用空间不足 2 GiB，已暂停采样":cap?@"采样总量接近 4 GiB，请移出旧归档后重新开启":moved<0?@"归档失败，原样本已保留":@"样本写入失败";
                [self emit:@"onSampleStatus" value:[self sampleStatus]];
            });
        }
    });
    return YES;
}
