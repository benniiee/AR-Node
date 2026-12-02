<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\CampusObject;
use App\Services\OpeningHours;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Campus objects: trees, benches, sheds, gates and parking lots. Any staff member may read them; only admins
 * place, change or remove them (like campus areas).
 */
class CampusObjectController extends Controller
{
    public function index(): JsonResponse
    {
        return response()->json(CampusObject::orderBy('id')->get());
    }

    public function store(Request $request): JsonResponse
    {
        abort_unless($request->user()->isAdmin(), 403);

        $object = new CampusObject($this->validated($request));
        $object->created_by = $request->user()->id;
        $object->save();

        return response()->json($object, 201);
    }

    public function show(CampusObject $campusObject): JsonResponse
    {
        return response()->json($campusObject);
    }

    public function update(Request $request, CampusObject $campusObject): JsonResponse
    {
        abort_unless($request->user()->isAdmin(), 403);

        $campusObject->update($this->validated($request, $campusObject));

        return response()->json($campusObject);
    }

    public function destroy(Request $request, CampusObject $campusObject): JsonResponse
    {
        abort_unless($request->user()->isAdmin(), 403);

        $campusObject->delete();

        return response()->json(['message' => 'Object removed']);
    }

    /**
     * Only a tree has a form, only a parking lot has cars, and only a gate has a name, hours, an access
     * and a guard house; for the other kinds they are cleared.
     *
     * @return array<string, mixed>
     */
    private function validated(Request $request, ?CampusObject $object = null): array
    {
        $required = $object ? 'sometimes' : 'required';
        $kind = $request->input('kind', $object?->kind);

        $data = $request->validate([
            'kind' => [$required, Rule::in(CampusObject::KINDS)],
            'latitude' => [$required, 'numeric', 'between:-90,90'],
            'longitude' => [$required, 'numeric', 'between:-180,180'],
            'rotation_deg' => ['sometimes', 'numeric', 'between:0,360'],
            'height_m' => ['sometimes', 'nullable', 'numeric', 'between:0.2,40'],
            // A parking lot can be much larger than a tree or a shed.
            'width_m' => ['sometimes', 'nullable', 'numeric', 'between:0.2,100'],
            'length_m' => ['sometimes', 'nullable', 'numeric', 'between:0.2,100'],
            // A pond's outline, drawn point by point (its latitude / longitude is its middle).
            'polygon' => [$kind === 'pond' ? $required : 'sometimes', 'nullable', 'array', 'min:3', 'max:200'],
            'polygon.*.lat' => ['required_with:polygon', 'numeric', 'between:-90,90'],
            'polygon.*.lng' => ['required_with:polygon', 'numeric', 'between:-180,180'],
            'form' => ['sometimes', 'nullable', Rule::in(CampusObject::TREE_FORMS)],
            'seed' => ['sometimes', 'integer', 'between:1,2147483647'],
            'parking_cars' => ['sometimes', 'nullable', 'array', 'max:100'],
            'parking_cars.*.type' => ['required_with:parking_cars', Rule::in(['sedan', 'suv', 'pickup', 'van', 'hatchback'])],
            'parking_cars.*.stall' => ['required_with:parking_cars', 'integer', 'min:0', 'max:99'],
            'name' => ['sometimes', 'nullable', 'string', 'max:80'],
            'access' => ['sometimes', 'nullable', Rule::in(CampusObject::GATE_ACCESS)],
            'guardhouse' => ['sometimes', 'boolean'],
            'style' => ['sometimes', 'nullable', Rule::in(CampusObject::GATE_STYLES)],
            'sign_text' => ['sometimes', 'nullable', 'string', 'max:60'],
            ...OpeningHours::rules(),
        ]);

        if ($kind === 'gate') {
            foreach (['name', 'sign_text'] as $field) {
                if (array_key_exists($field, $data)) {
                    $data[$field] = ($text = trim((string) $data[$field])) === '' ? null : $text;
                }
            }
            if (array_key_exists('opening_hours', $data)) {
                $data['opening_hours'] = OpeningHours::normalize($data['opening_hours']);
            }
        } else {
            $data['name'] = null;
            $data['opening_hours'] = null;
            $data['access'] = null;
            $data['guardhouse'] = false;
            $data['style'] = null;
            $data['sign_text'] = null;
        }

        if ($kind !== 'tree') {
            $data['form'] = null;
        }

        if ($kind !== 'pond') {
            $data['polygon'] = null;
        } elseif (isset($data['polygon'])) {
            $data['polygon'] = array_map(fn (array $p): array => ['lat' => (float) $p['lat'], 'lng' => (float) $p['lng']], array_values($data['polygon']));
        }

        if ($kind !== 'parking') {
            $data['parking_cars'] = null;
        } elseif (isset($data['parking_cars'])) {
            $cars = $data['parking_cars'] ?? [];
            $stalls = (int) floor(((float) ($data['length_m'] ?? $object?->length_m ?? 20)) / 2.5)
                * (((float) ($data['width_m'] ?? $object?->width_m ?? 16)) >= 16 ? 2 : 1);
            $seen = [];
            foreach ($cars as $index => $car) {
                $stall = (int) $car['stall'];
                abort_if(isset($seen[$stall]), 422, "Parking stall {$stall} is occupied more than once.");
                abort_if($stall >= $stalls, 422, "Parking stall {$stall} does not exist for this lot size.");
                $seen[$stall] = true;
                $cars[$index] = ['type' => $car['type'], 'stall' => $stall];
            }
            $data['parking_cars'] = $cars;
        }

        return $data;
    }
}
