// Convert a STEP file to one binary STL per solid: step2stl model.step out-folder
// OrcaSlicer's command line cannot open STEP files, so this uses the same geometry library it does.
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRep_Tool.hxx>
#include <Interface_Static.hxx>
#include <Poly_Triangulation.hxx>
#include <STEPControl_Reader.hxx>
#include <Standard_Failure.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Face.hxx>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

static bool save(const TopoDS_Shape& shape, const std::string& path) {
    std::vector<float> points;
    for (TopExp_Explorer it(shape, TopAbs_FACE); it.More(); it.Next()) {
        const TopoDS_Face face = TopoDS::Face(it.Current());
        TopLoc_Location place;
        Handle(Poly_Triangulation) mesh = BRep_Tool::Triangulation(face, place);
        if (mesh.IsNull()) continue;
        const gp_Trsf move = place.Transformation();
        const bool flip = (face.Orientation() == TopAbs_REVERSED) != move.IsNegative();
        for (int i = 1; i <= mesh->NbTriangles(); ++i) {
            int n[3];
            mesh->Triangle(i).Get(n[0], n[1], n[2]);
            if (flip) std::swap(n[1], n[2]);
            for (int k : n) {
                const gp_Pnt p = mesh->Node(k).Transformed(move);
                points.insert(points.end(), {float(p.X()), float(p.Y()), float(p.Z())});
            }
        }
    }
    if (points.empty()) return false;
    std::FILE* out = std::fopen(path.c_str(), "wb");
    if (!out) return false;
    const char header[80] = "step2stl";
    const float normal[3] = {0, 0, 0};
    const uint32_t count = uint32_t(points.size() / 9);
    const uint16_t none = 0;
    std::fwrite(header, 1, 80, out);
    std::fwrite(&count, 4, 1, out);
    for (uint32_t i = 0; i < count; ++i) {
        std::fwrite(normal, 4, 3, out);
        std::fwrite(&points[i * 9], 4, 9, out);
        std::fwrite(&none, 2, 1, out);
    }
    return std::fclose(out) == 0;
}

int main(int argc, char** argv) {
    if (argc != 3) return 2;
    try {
        STEPControl_Reader reader;
        Interface_Static::SetCVal("xstep.cascade.unit", "MM");
        if (reader.ReadFile(argv[1]) != IFSelect_RetDone) return 3;
        reader.TransferRoots();
        const TopoDS_Shape shape = reader.OneShape();
        if (shape.IsNull()) return 3;
        BRepMesh_IncrementalMesh(shape, 0.02, Standard_False, 0.3, Standard_True);
        int number = 0;
        const std::string folder = argv[2];
        for (TopExp_Explorer it(shape, TopAbs_SOLID); it.More(); it.Next())
            if (save(it.Current(), folder + "/" + std::to_string(number) + ".stl")) ++number;
        if (!number && save(shape, folder + "/0.stl")) ++number;  // surfaces without a solid
        return number ? 0 : 4;
    } catch (const Standard_Failure& error) {
        std::cerr << error.GetMessageString() << std::endl;
        return 5;
    }
}
