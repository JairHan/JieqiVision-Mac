#include "../JJReader.hpp"

extern "C" __declspec(dllexport) void readTray(const uint8_t *rgba,int w,int h,
    double x,double y,double dx,double dy,int *counts) noexcept {
    try {
        auto tray=JJ::readTray(JJ::Raster(w,h,rgba),x,y,dx,dy);
        std::copy(tray.begin(),tray.end(),counts);
    } catch(...) { std::fill_n(counts,16,0); }
}

extern "C" __declspec(dllexport) int inspect(const uint8_t *rgba,int w,int h,
    const double *boxes,int count,double *grid,int *squares) noexcept {
    try {
        JJ::Boxes input(count);
        for(auto &b:input){
            std::copy_n(boxes,6,b.begin());
            boxes+=6;
        }
        JJ::Grid fit{grid[0],grid[1],grid[2]/8,grid[3]/9};
        auto result=JJ::inspectGrid(JJ::Raster(w,h,rgba),input,fit);
        grid[0]=fit.x;grid[1]=fit.y;grid[2]=fit.dx;grid[3]=fit.dy;
        for(const auto &a:result.squares){
            std::copy(a.begin(),a.end(),squares);
            squares+=8;
        }
        return result.covered ? -1 : result.solid;
    } catch(...) { return -2; }
}
