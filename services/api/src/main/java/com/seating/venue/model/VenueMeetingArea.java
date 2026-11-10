package com.seating.venue.model;

import com.seating.venue.model.VenueFootprint.Bounds;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;

import java.util.List;

/** 在与原型一致的 0.25 米网格上寻找最大无障碍矩形。 */
final class VenueMeetingArea {
    private static final double STEP = 0.25;
    private static final double EPSILON = 0.001;

    private VenueMeetingArea() { }

    static Bounds featureBounds(SpaceFeature feature) {
        return new Bounds(feature.x() - feature.width() / 2, feature.x() + feature.width() / 2,
                feature.z() - feature.depth() / 2, feature.z() + feature.depth() / 2);
    }

    static boolean intersects(Bounds a, Bounds b) {
        return a.maxX() > b.minX() && a.minX() < b.maxX() && a.maxZ() > b.minZ() && a.minZ() < b.maxZ();
    }

    static boolean contains(Bounds outer, Bounds inner) {
        return inner.minX() >= outer.minX() - EPSILON && inner.maxX() <= outer.maxX() + EPSILON
                && inner.minZ() >= outer.minZ() - EPSILON && inner.maxZ() <= outer.maxZ() + EPSILON;
    }

    static Bounds largest(double roomWidth, double roomDepth, Bounds region, List<Bounds> obstacles) {
        int cols = (int) (roomWidth / STEP);
        int rows = (int) (roomDepth / STEP);
        int[][] marks = new int[rows + 1][cols + 1];
        // 二维差分只标记四个角，标记成本与障碍面积无关。
        for (Bounds obstacle : obstacles) {
            double x0 = Math.max(region.minX(), obstacle.minX()), x1 = Math.min(region.maxX(), obstacle.maxX());
            double z0 = Math.max(region.minZ(), obstacle.minZ()), z1 = Math.min(region.maxZ(), obstacle.maxZ());
            if (x0 >= x1 || z0 >= z1) continue;
            int left = index(x0, cols, false), right = index(x1, cols, true);
            int top = index(z0, rows, false), bottom = index(z1, rows, true);
            marks[top][left]++;
            marks[top][right]--;
            marks[bottom][left]--;
            marks[bottom][right]++;
        }
        int[] heights = new int[cols];
        int[] stack = new int[cols];
        Rectangle best = new Rectangle(0, -1, 0, 0);
        for (int row = 0; row < rows; row++) {
            for (int col = 0; col < cols; col++) {
                if (row > 0) marks[row][col] += marks[row - 1][col];
                if (col > 0) marks[row][col] += marks[row][col - 1];
                if (row > 0 && col > 0) marks[row][col] -= marks[row - 1][col - 1];
                boolean inRegion = (col + 1) * STEP > region.minX() + EPSILON
                        && col * STEP < region.maxX() - EPSILON && (row + 1) * STEP > region.minZ() + EPSILON
                        && row * STEP < region.maxZ() - EPSILON;
                heights[col] = marks[row][col] == 0 && inRegion ? heights[col] + 1 : 0;
            }
            // 把每列连续空格视为柱高，用单调栈在线性时间内求这一行的最大矩形。
            int top = -1;
            for (int col = 0; col <= cols; col++) {
                int height = col == cols ? 0 : heights[col];
                while (top >= 0 && heights[stack[top]] > height) {
                    int priorHeight = heights[stack[top--]];
                    int left = top < 0 ? 0 : stack[top] + 1;
                    Rectangle candidate = new Rectangle(left, col - 1, row, priorHeight);
                    if (candidate.betterThan(best)) best = candidate;
                }
                if (col < cols) stack[++top] = col;
            }
        }
        if (best.area() == 0) return null;
        return new Bounds(Math.max(region.minX(), best.left() * STEP), Math.min(region.maxX(), (best.right() + 1) * STEP),
                Math.max(region.minZ(), (best.row() - best.height() + 1) * STEP),
                Math.min(region.maxZ(), (best.row() + 1) * STEP));
    }

    private static int index(double n, int max, boolean ceil) {
        return Math.max(0, Math.min(max, (int) (ceil ? Math.ceil(n / STEP) : Math.floor(n / STEP))));
    }

    private record Rectangle(int left, int right, int row, int height) {
        int area() { return (right - left + 1) * height; }

        boolean betterThan(Rectangle best) {
            return area() > best.area() || area() == best.area() && row == best.row()
                    && (left < best.left() || left == best.left() && right < best.right());
        }
    }
}
