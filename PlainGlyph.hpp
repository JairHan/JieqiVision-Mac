#pragma once
#include <algorithm>
#include <cmath>
#include <array>
#include <vector>

// 无圆盘的网页皮肤只画红黑字。把中心笔画与暖色棋盘分开，在模型输入中特征归一，
// 既不改用户图像，也不按开局位置猜子。仅在整盘识别已失败时运行。
namespace PlainGlyph {
struct Patch {
    int red=0,black=0,total=0;
    int color()const{
        if(red>total*.053 && red>black*3)return 1;
        if(black>total*.053 && black>red*3)return 2;
        return 0;
    }
};
inline bool classify(std::vector<float>& tensor,std::array<int,90>& expected) {
    constexpr int W=280,H=315,P=W*H;
    constexpr float mu[]={123.675f,116.28f,103.53f},sd[]={58.395f,57.12f,57.375f};
    std::array<Patch,90> cells{};
    // 采样网格首末交点在 (17.5,17.5) 与 (262.5,297.5)，单位为归一化张量像素。
    const float stepX=245.f/8,stepY=280.f/9;
    auto ink=[&](int i){
        float r=tensor[i]*sd[0]+mu[0],g=tensor[i+P]*sd[1]+mu[1],b=tensor[i+2*P]*sd[2]+mu[2];
        if(r>125&&r-g>63&&g<139&&r-b>60)return 1;
        if(g<106 && r<108 && b>=r-9 && b<135)return 2;
        return 0;
    };
    int light=0,n=0;
    for(int i=0;i<90;i++){
        auto& a=cells[i];
        int cx=std::round(17.4f+stepX*(i%9)),cy=std::round(17.4f+stepY*(i/9));
        for(int y=cy-11;y<=cy+11;y++)for(int x=cx-11;x<=cx+11;x++){
            const int j=y*W+x;
            const int k=ink(j);
            a.red+=k==1;a.black+=k==2;a.total++;
            light+=tensor[j+P]*sd[1]+mu[1]>148;n++;
        }
        expected[i]=a.color();
    }
    const int pieces=std::count_if(expected.begin(),expected.end(),[](int c){return c>0;});
    if(pieces<4||pieces>32||light<n*.65)return false;
    for(int i=0;i<90;i++){
        if(!expected[i])continue;
        double cx=17.4+stepX*(i%9),cy=17.4+stepY*(i/9);
        for(int y=cy-14;y<cy+15;y++)for(int x=cx-14;x<cx+15;x++){
            const int j=y*W+x;
            const double d=(x-cx)*(x-cx)+(y-cy)*(y-cy);
            if(d>199)continue;
            if(ink(j)==expected[i] && d<145)continue;
            for(int c=0;c<3;c++){
                const float base= c==0?249:c==1?238:208;
                const float rim=expected[i]==1&&c==0?193:62;
                tensor[j+c*P]=((d>154&&d<181?rim:base)-mu[c])/sd[c];
            }
        }
    }
    return true;
}
}

