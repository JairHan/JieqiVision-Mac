#include "Vision.hpp"
#include "JJReader.hpp"

// 自动定位后只重采样棋盘，避免将计时器、被吃棋子和按钮当成盘内棋子。
static NSDictionary *scanFrame(Detector &det,CGImageRef img,CGRect manual) {
    CGFloat w=CGImageGetWidth(img),h=CGImageGetHeight(img);
    CGRect board=CGRectZero;
    bool fixed=!CGRectIsEmpty(manual);
    if(fixed) board=CGRectMake(manual.origin.x*w,manual.origin.y*h,manual.size.width*w,manual.size.height*h);
    else {
        NSArray *all=det.predict(img);
        for(NSArray *b in all) {
            if([b[0] intValue]!=4 || [b[1] floatValue]<.28)continue;
            double width=[b[4] doubleValue],height=[b[5] doubleValue];
            if(width<110 || width/height<.61 || width/height>1.19)continue;
            board=CGRectMake([b[2] doubleValue]-width/2,[b[3] doubleValue]-height/2,width,height);
            break;
        }
    }
    if(CGRectIsEmpty(board))return @{@"error":@"没找到完整棋盘，请放大窗口或框选棋盘"};
    const auto rect=CGRectIntegral(CGRectIntersection(CGRectInset(board,-board.size.width*.09,-board.size.height*.08),CGRectMake(0,0,w,h)));
    CGImageRef crop=CGImageCreateWithImageInRect(img,rect);
    if(!crop) return @{@"error":@"请重新框选棋盘"};
    NSArray *boxes=det.predict(crop);
    CGRect grid=CGRectOffset(board,-rect.origin.x,-rect.origin.y);
    if(!fixed)for(NSArray *b in boxes) {
        if([b[0] intValue]!=4 || [b[1] doubleValue]<.35)continue;
        double width=[b[4] doubleValue],height=[b[5] doubleValue];
        if(width<.77*grid.size.width || height<.76*grid.size.height) continue;
        grid=CGRectMake([b[2] doubleValue]-width/2,[b[3] doubleValue]-height/2,width,height);
        break;
    }
    NSDictionary *jj=JJ::inspect(crop,boxes,grid);
    if([jj[@"covered"] boolValue]){
        CGImageRelease(crop);
        return @{@"error":@"当前是结算页，等待新对局",@"covered":@YES};
    }
    // 只有多枚棋子同时命中 JJ 字体时才启用逐格路径，其他皮肤保留原有识别流程。
    BOOL standard=[jj[@"solid"] intValue]>=5;
    // 只有存在不清晰的格子时才额外跑独立的棋子定位和字形网络。
    // 原始检测框仍供逐格识别检查移动和遮挡，两条路径的结果不互相覆盖。
    bool weak=false;
    if(standard)for(NSArray *a in jj[@"squares"]){
        if([a[0] intValue]>=0 && ([a[1] intValue]<620 || [a[2] intValue]<90 || [a[3] intValue]<30)){
            weak=true;break;
        }
    }
    // 保留二次裁剪在整帧中的偏移，以便还原投屏的实际交点坐标。
    NSMutableDictionary *frame=[@{@"jj":jj?:@{},@"source":@[@(rect.origin.x),@(rect.origin.y),@(w),@(h)],
        @"outline":@[],@"boxes":boxes,@"grid":@[@(grid.origin.x),@(grid.origin.y),@(grid.size.width),@(grid.size.height)]} mutableCopy];
    if(!standard || weak){
        NSArray *rough=det.predict(crop,true);
        NSDictionary *generic=@{@"boxes":det.classify(crop,boxes,rough,grid),@"outline":rough};
        if(standard)frame[@"alternate"]=generic;
        else [frame addEntriesFromDictionary:generic];
    }
    CGImageRelease(crop);
    return frame;
}
