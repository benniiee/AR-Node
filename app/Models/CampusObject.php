<?php

namespace App\Models;

use Database\Factories\CampusObjectFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/**
 * A thing placed on the campus besides buildings and paths: a tree (casts shade for heat routing),
 * a bench, a shed, a gate (an opening in a wall that routes pass through), or a parking lot with cars. Placed by an admin,
 * like a building in a city-builder game. src/campusObjects.js draws and uses them.
 *
 * @property int $id
 * @property string $kind
 * @property float $latitude
 * @property float $longitude
 * @property float $rotation_deg
 * @property float|null $height_m
 * @property float|null $width_m
 * @property float|null $length_m
 * @property string|null $form
 * @property int $seed
 * @property string|null $name
 * @property array<string, list<array{0: string, 1: string}>>|null $opening_hours
 * @property string|null $access
 * @property bool $guardhouse
 * @property string|null $style
 * @property string|null $sign_text
 */
class CampusObject extends Model
{
    /** @use HasFactory<CampusObjectFactory> */
    use HasFactory;

    /** The kinds of object (src/campusObjects.js OBJECT_KINDS). */
    public const KINDS = ['tree', 'bench', 'shed', 'gate', 'parking', 'pond'];

    /** A tree's shape (src/campusObjects.js TREE_FORMS). */
    public const TREE_FORMS = ['round', 'spreading', 'canopy', 'tall', 'palm', 'banana'];

    /** Who a gate is for (src/campusObjects.js GATE_ACCESS); null means everyone. */
    public const GATE_ACCESS = ['everyone', 'vehicles', 'staff'];

    /** How a gate looks (src/campusObjects.js GATE_STYLES); null means plain. */
    public const GATE_STYLES = ['plain', 'framed', 'arch', 'twin'];

    protected $fillable = ['kind', 'name', 'latitude', 'longitude', 'rotation_deg', 'height_m', 'width_m', 'length_m', 'polygon', 'form', 'seed', 'parking_cars', 'opening_hours', 'access', 'guardhouse', 'style', 'sign_text'];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'latitude' => 'float',
            'polygon' => 'array',
            'longitude' => 'float',
            'rotation_deg' => 'float',
            'height_m' => 'float',
            'width_m' => 'float',
            'length_m' => 'float',
            'seed' => 'integer',
            'parking_cars' => 'array',
            'opening_hours' => 'array',
            'guardhouse' => 'boolean',
        ];
    }
}
