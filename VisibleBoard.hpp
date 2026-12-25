#pragma once
// 明棋在窗口内可带工具栏、标记、圆盘或直接写在网格上的字。先尝试整盘识别，
// 低置信度时才开启第二次推理；其他路径依然可以回退到独立定位和单字复核。
static NSDictionary *readVisibleBoard(Detector &det,CGImageRef img,CGRect board,bool verify) {
    const CGFloat w=CGImageGetWidth(img),h=CGImageGetHeight(img);
    auto position=det.layout->read(img,board);
    if(!position&&CGRectIsEmpty(board)&&w/h>.81&&w/h<.99){
        board=CGRectMake(w/18,h/20,w*8/9,h*9/10);
        position=det.layout->read(img,board);
    }
    if(!position)return nil;
    if([position[@"weak"] intValue]>0||[position[@"kings"] intValue]!=2){
        // 正反两次分类若对每一格的身份完全一致，可采用置信度较高的一次。
        auto other=det.layout->read(img,board,true);
        if(other && [other[@"kings"] intValue]==2 && [other[@"weak"] intValue]<[position[@"weak"] intValue]){
            bool agree=true;
            for(int i=0;i<90;i++)
                if(![position[@"layout"][i][0] isEqual:other[@"layout"][i][0]]){agree=false;break;}
            if(agree)position=other;
        }
    }
    if([position[@"kings"] intValue]!=2||[position[@"weak"] intValue]>3){
        // 透明字皮肤必须同时满足墨色占用图与整盘模型的一致性检查。
        auto plain=det.layout->read(img,board,false,true);
        if(!plain||[plain[@"mismatch"] intValue]||[plain[@"kings"] intValue]!=2||[plain[@"weak"] intValue]>2)return nil;
        position=plain;
    }
    NSArray *g=position[@"grid"];
    CGRect grid=CGRectMake([g[0] doubleValue],[g[1] doubleValue],[g[2] doubleValue],[g[3] doubleValue]);
    const double dx=grid.size.width/8,dy=grid.size.height/9;
    // 即使单格分数很高，整盘出现同色第三匹马或第三辆车仍不可信。此时启用独立证据。
    constexpr int limits[]={90,0,1,2,2,2,2,2,5,1,2,2,2,2,2,5};
    int counts[16]={}; bool overflow=false,ambiguousFace=false;
    for(NSArray *cell in position[@"layout"]){
        int id=[cell[0] intValue];
        if(id>=2 && id<16 && ++counts[id]>limits[id])overflow=true;
        // 马、炮、车和兵卒在有阴影的木纹棋盘上可能被高分误读，即使刚好还没超出库存。
        // 吃掉另一匹马以后，不能因此放弃对同一枚卒的独立复核。
        if(id>=2&&id<16&&((id-2)%7)>=3&&[cell[1]doubleValue]<.965)ambiguousFace=true;
    }
    bool needCheck=overflow||[position[@"weak"] intValue]>0||
                   ((ambiguousFace||verify)&&![position[@"plain"]boolValue]);
    if(!needCheck&&!verify)return position;
    NSMutableDictionary *out=[position mutableCopy];
    NSArray *boxes=det.predict(img);
    if(needCheck){
        // 车卒、马炮分歧必须由字形网络和格内笔画独立支持，候选仍需走棋规检查。
        NSDictionary *wood=JJ::inspect(img,boxes,grid);
        if([wood[@"solid"] intValue]>=5){
            out[@"woodCheck"]=wood[@"squares"];
            out[@"glyphCheck"]=det.classify(img,boxes,@[],grid);
        }
    }
    if(verify){
        // 点击前额外过滤半途飞行和中心偏离交点的实体。普通预览不为这次检查付出开销。
        JJ::Grid fit{grid.origin.x,grid.origin.y,dx,dy};
        fit.fit(JJ::boxList(boxes));
        int anchors=0,badPose=0,badFit=0;
        double errorPose=0,errorFit=0;
        for(NSArray *b in boxes){
            if([b[0] intValue]<5||[b[1] doubleValue]<.76||[b[4] doubleValue]<dx*.58||[b[4] doubleValue]>dx*1.28||
               [b[5] doubleValue]<dy*.58||[b[5] doubleValue]>dy*1.28)continue;
            double x=[b[2] doubleValue],y=[b[3] doubleValue];
            int c=lround((x-grid.origin.x)/dx),r=lround((y-grid.origin.y)/dy);
            if(c<0||c>8||r<0||r>9)continue;
            NSArray *pt=position[@"points"][r*9+c];
            double poseDelta=std::max(fabs([pt[0] doubleValue]-x)/dx,fabs([pt[1] doubleValue]-y)/dy);
            double fitDelta=std::max(fabs(fit.px(c,r)-x)/dx,fabs(fit.py(r)-y)/dy);
            errorPose+=poseDelta;errorFit+=fitDelta;
            badPose+=poseDelta>.207;badFit+=fitDelta>.195;
            anchors++;
        }
        // 仅当大量棋子共同支持另一个网格且所有实体都在交点附近，才替换四角模型的系统偏移。
        // 单个浮子不会使整盘网格跟着它走，任何无法对齐的实体仍然阻止自动操作。
        if(anchors>=10 && badFit==0 && errorFit<errorPose*.8){
            NSMutableArray *calibrated=[NSMutableArray arrayWithCapacity:90];
            for(int r=0;r<10;r++)for(int c=0;c<9;c++)
                [calibrated addObject:@[@(fit.px(c,r)),@(fit.py(r))]];
            out[@"points"]=calibrated;
            out[@"calibrated"]=@YES;
        }else if(badPose){
            return @{@"error":@"棋子还在移动，未点击"};
        }
    }
    return out;
}
